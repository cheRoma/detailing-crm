import { Prisma } from '@prisma/client';
import { zonedDateString } from '../reports/zoned-year';

const zero = new Prisma.Decimal(0);
export const moscowDay = (date: Date) => zonedDateString(date, 'Europe/Moscow');

/** A DATE column is represented by Prisma as midnight UTC; the day itself is Moscow's. */
export function bonusExpiry(date: Date): Date {
  const [year, month, day] = moscowDay(date).split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 6, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last;
}

export interface LedgerMovement {
  id: bigint;
  grantId: bigint | null;
  orderId: string | null;
  amount: Prisma.Decimal;
  createdAt: Date;
  expiresOn: Date | null;
}

interface Lot {
  grant: LedgerMovement;
  expiry: string;
  net: Prisma.Decimal;
  free: Prisma.Decimal;
}

interface Cover {
  creditor: Lot;
  debtor: Lot;
  amount: Prisma.Decimal;
}

function fefo(a: Lot, b: Lot) {
  return a.expiry.localeCompare(b.expiry) ||
    a.grant.createdAt.getTime() - b.grant.createdAt.getTime() ||
    (a.grant.id < b.grant.id ? -1 : a.grant.id > b.grant.id ? 1 : 0);
}

/** Positive lots cover negative lots as of the transaction date. An existing cover survives the
 * creditor's expiry: those points had already been used to settle the debt. Reinstating a payment
 * releases its covers, but an expired creditor cannot be spent again or cover a different debt. */
function coverDebts(lots: Map<bigint, Lot>, existing: Cover[], day: string): Cover[] {
  const covers: Cover[] = [];
  for (const lot of lots.values()) lot.free = lot.net;

  function cover(creditor: Lot, debtor: Lot, limit: Prisma.Decimal) {
    const amount = Prisma.Decimal.min(creditor.free, debtor.free.neg(), limit);
    if (!amount.gt(0)) return;
    creditor.free = creditor.free.sub(amount);
    debtor.free = debtor.free.add(amount);
    covers.push({ creditor, debtor, amount });
  }
  for (const edge of existing) cover(edge.creditor, edge.debtor, edge.amount);
  const credits = [...lots.values()].filter(lot => lot.free.gt(0) && lot.expiry >= day).sort(fefo);
  let first = 0;
  for (const debtor of lots.values()) {
    while (debtor.free.lt(0) && first < credits.length) {
      const creditor = credits[first];
      cover(creditor, debtor, creditor.free);
      if (creditor.free.isZero()) first++;
    }
  }
  return covers;
}

/** Movements in database sequence order. `free` can remain negative internally; the counter only
 * offers unpledged, unexpired points. The earning order is excluded *after* settling client debt. */
export function projectBalance(rows: LedgerMovement[], at: Date, excludeOrderId?: string) {
  const lots = new Map<bigint, Lot>();
  let covers: Cover[] = [];
  let uncoveredDebt = false;
  for (const row of rows) {
    let lot: Lot;
    if (row.grantId === null) {
      if (!row.expiresOn) throw new Error('Loyalty grant without expiry');
      lot = { grant: row, expiry: row.expiresOn.toISOString().slice(0, 10), net: zero, free: zero };
      lots.set(row.id, lot);
    } else {
      const source = lots.get(row.grantId);
      if (!source) throw new Error('Missing loyalty grant');
      lot = source;
    }
    lot.net = lot.net.add(row.amount);
    lot.free = lot.free.add(row.amount);
    if (lot.free.isNegative() || uncoveredDebt || covers.length) {
      covers = coverDebts(lots, covers, moscowDay(row.createdAt));
      uncoveredDebt = [...lots.values()].some(candidate => candidate.free.lt(0));
    }
  }

  const day = moscowDay(at);
  const active = [...lots.values()].filter(lot => lot.free.gt(0) && lot.expiry >= day);
  const accountAvailable = active.reduce((sum, lot) => sum.add(lot.free), zero);
  const credits = active.filter(lot => lot.grant.orderId !== excludeOrderId).sort(fefo);
  const available = credits.reduce((sum, lot) => sum.add(lot.free), zero);
  const nextDate = credits[0]?.expiry;
  const nextExpiry = nextDate ? {
    date: nextDate,
    amount: credits.filter(lot => lot.expiry === nextDate).reduce((sum, lot) => sum.add(lot.free), zero).toFixed(2),
  } : null;
  return {
    available, accountAvailable, nextExpiry,
    allocate(amount: Prisma.Decimal) {
      if (!amount.gt(0) || amount.gt(available)) throw new Error('Requested allocation exceeds available bonuses');
      const allocations: { grantId: bigint; amount: Prisma.Decimal }[] = [];
      let left = amount;
      for (const lot of credits) {
        const take = Prisma.Decimal.min(left, lot.free);
        allocations.push({ grantId: lot.grant.id, amount: take });
        left = left.sub(take);
        if (left.isZero()) break;
      }
      return allocations;
    },
  };
}
