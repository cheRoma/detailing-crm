import { Prisma } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { REPORT_CODES } from './report-error-codes';

export function parseRange(from: string, to: string): { start: Date; end: Date } {
  const start = new Date(`${from?.slice(0, 10)}T00:00:00.000Z`);
  const end = new Date(`${to?.slice(0, 10)}T23:59:59.999Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw badRequestWithCode('Invalid from/to date', REPORT_CODES.INVALID_RANGE);
  }
  if (end < start) throw badRequestWithCode('to must be on or after from', REPORT_CODES.RANGE_END_BEFORE_START);
  return { start, end };
}

export function avgCheck(revenue: Prisma.Decimal, count: number): Prisma.Decimal {
  if (count === 0) return new Prisma.Decimal(0);
  return revenue.div(count).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

const R2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface ItemParticipant {
  userId: string;
  sharePct: Prisma.Decimal;
  personalPercent?: Prisma.Decimal | null;
}

export interface ItemForCommission {
  price: Prisma.Decimal;
  qty: number;
  /** Internal work uses its class tariff for pay, but adds no billed work to worksTotal. */
  billed?: boolean;
  masterId?: string | null;
  // Optional so legacy call sites/tests don't need to supply it; real order items always carry one.
  serviceId?: string;
  /**
   * How the line is split. PCT / FIXED name the STUDIO's cut (percent of lineTotal, or a fixed sum);
   * MASTER_FIXED names the MASTERS' pool instead — N per unit of work, the studio keeps the rest
   * (glass fitting: 1 500 ₽ to whoever fitted it, whatever the client paid).
   */
  masterStudioCutKind: 'PCT' | 'FIXED' | 'MASTER_FIXED';
  masterStudioCutValue: Prisma.Decimal;
  masters?: ItemParticipant[];
}

/** Effective participants of an item: explicit masters, else the legacy single master at 100%. */
export function participantsOf(item: Pick<ItemForCommission, 'masters' | 'masterId'>, orderMasterId: string | null): ItemParticipant[] {
  if (item.masters && item.masters.length > 0) return item.masters;
  const m = item.masterId ?? orderMasterId;
  return m ? [{ userId: m, sharePct: new Prisma.Decimal(100) }] : [];
}

// Assumes caller-validated shares (see setItemMasters, Task A4): a 0% participant yields a zero-works entry, and non-100 sums make Σ works ≠ Σ itemWorks.
/** Full-precision works attributed to each master across an order's items (no rounding). */
export function worksByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
): Map<string, Prisma.Decimal> {
  const works = new Map<string, Prisma.Decimal>();
  for (const it of items) {
    if (it.billed === false) continue;
    const itemWorks = it.price.mul(it.qty);
    for (const p of participantsOf(it, orderMasterId)) {
      const attributed = itemWorks.mul(p.sharePct).div(100);
      works.set(p.userId, (works.get(p.userId) ?? new Prisma.Decimal(0)).add(attributed));
    }
  }
  return works;
}

/**
 * Studio's cut of a line, clamped into [0, lineTotal] for BOTH kinds: the studio never takes more than
 * the line (guarding overpay of nothing) and never less than nothing (a negative cut would inflate the
 * pool above lineTotal and overpay the master). We floor here rather than trust a distant validator.
 */
function studioCutOf(item: ItemForCommission): Prisma.Decimal {
  const lineTotal = item.price.mul(item.qty);
  const zero = new Prisma.Decimal(0);
  if (item.masterStudioCutKind === 'MASTER_FIXED') {
    // The pool is what is fixed here; the studio's cut is whatever the line leaves after it.
    const pool = Prisma.Decimal.max(zero, Prisma.Decimal.min(item.masterStudioCutValue.mul(item.qty), lineTotal));
    return lineTotal.sub(pool);
  }
  if (item.masterStudioCutKind === 'FIXED') {
    return Prisma.Decimal.max(zero, Prisma.Decimal.min(item.masterStudioCutValue, lineTotal));
  }
  return Prisma.Decimal.max(zero, R2(lineTotal.mul(item.masterStudioCutValue).div(100)));
}

/** Masters' pool for a line = lineTotal − studio cut, floored at 0 (never rely on a distant validator). */
function masterPoolOf(item: ItemForCommission): Prisma.Decimal {
  const lineTotal = item.price.mul(item.qty);
  return Prisma.Decimal.max(new Prisma.Decimal(0), lineTotal.sub(studioCutOf(item)));
}

/** One item's contribution to one master, full precision, before any rounding. */
export interface CommissionLine {
  /**
   * Position in the payroll input array (billed and internal work), used to attach the source.
   * `null` only from `orderPayLinesByMaster` in manual mode: the sum was written for the whole order
   * («Расходы»), not for a line, and pinning it to one would invent an attribution nobody made.
   */
  itemIndex: number | null;
  amount: Prisma.Decimal;
}

/**
 * Full-precision payout per master, BROKEN DOWN BY ITEM and kept in item order.
 *
 * This is the single place where «what this line pays this master» is decided. Both the total
 * (`commissionByMaster`) and the breakdown (`commissionLinesByMaster`) are derived from it, so the
 * split rule (studio cut → pool → share) exists exactly once. Change `sharePct` or the cut rule and
 * both move together; there is no second sum to forget.
 *
 * A 0%-share participant yields a 0.00 line rather than no line: he was assigned to that work and got
 * nothing for it, and that is a thing he is entitled to see and ask about.
 */
function payoutLinesByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
): Map<string, CommissionLine[]> {
  const out = new Map<string, CommissionLine[]>();
  for (const [itemIndex, it] of items.entries()) {
    const pool = masterPoolOf(it);
    for (const p of participantsOf(it, orderMasterId)) {
      // A personal rate replaces a percentage split only. Both fixed-ruble agreements
      // (including MASTER_FIXED piecework per unit) keep the service's explicit pool.
      const base = it.masterStudioCutKind === 'PCT' && p.personalPercent != null
        ? it.price.mul(it.qty).mul(p.personalPercent).div(100)
        : pool;
      const amount = base.mul(p.sharePct).div(100);
      const arr = out.get(p.userId) ?? [];
      arr.push({ itemIndex, amount });
      out.set(p.userId, arr);
    }
  }
  return out;
}

/** Full-precision payout per master: Σ over items of pool × share, no rounding until the caller. */
function payoutByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
): Map<string, Prisma.Decimal> {
  const out = new Map<string, Prisma.Decimal>();
  for (const [userId, lines] of payoutLinesByMaster(items, orderMasterId)) {
    out.set(userId, lines.reduce((acc, l) => acc.add(l.amount), new Prisma.Decimal(0)));
  }
  return out;
}

/**
 * The same payout, opened up: per-item amounts that sum EXACTLY to `commissionByMaster`'s total.
 *
 * They cannot do that by rounding each line on its own. The commission is rounded ONCE per
 * (order, master), over the sum of the lines — so lines rounded independently miss the total by a
 * kopeck or two. Here each line is the difference between two rounded RUNNING totals, which makes the
 * sum identical to the rounded grand total by construction, for any prices and any shares.
 *
 * The price of that guarantee: a single line may sit a kopeck away from what it would round to alone.
 * That is the honest trade — the alternative is a screen whose lines do not add up to the number
 * printed above them, and a reader who stops trusting both.
 */
export function commissionLinesByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
): Map<string, CommissionLine[]> {
  const out = new Map<string, CommissionLine[]>();
  for (const [userId, lines] of payoutLinesByMaster(items, orderMasterId)) {
    let running = new Prisma.Decimal(0);
    let emitted = new Prisma.Decimal(0);
    const rounded: CommissionLine[] = [];
    for (const l of lines) {
      running = running.add(l.amount);
      const upTo = R2(running); // rounded running total — same rounding the aggregate applies at the end
      rounded.push({ itemIndex: l.itemIndex, amount: upTo.sub(emitted) });
      emitted = upTo;
    }
    out.set(userId, rounded);
  }
  return out;
}

/**
 * Per-master works total and round2 payout, rounded ONCE per (order,master).
 * `works` = lineTotal × share/100 (how much work the master did — unchanged); `commission` is the
 * new payout: the studio takes its cut off each line, and the remaining pool splits by share.
 * A single legacy master maps to one 100%-share participant.
 */
export function commissionByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
): Map<string, { works: Prisma.Decimal; commission: Prisma.Decimal }> {
  const works = worksByMaster(items, orderMasterId);
  const payout = payoutByMaster(items, orderMasterId);
  const out = new Map<string, { works: Prisma.Decimal; commission: Prisma.Decimal }>();
  for (const m of new Set([...works.keys(), ...payout.keys()])) {
    out.set(m, {
      works: works.get(m) ?? new Prisma.Decimal(0),
      commission: R2(payout.get(m) ?? new Prisma.Decimal(0)), // round ONCE per (order,master)
    });
  }
  return out;
}

const ZERO = new Prisma.Decimal(0);

/** One «Зарплата» row of an order's expenses: this person gets exactly this for this order. */
export interface PayRow {
  userId: string;
  amount: Prisma.Decimal;
}

/**
 * Pay per person for ONE order — the single door every payroll reader goes through.
 *
 * No PAY rows ⇒ exactly `commissionByMaster` (the service's split). A PAY row REPLACES the share of
 * ITS person only: he gets exactly the written amount for the whole order (never the amount plus his
 * shares — one person, one door, so nobody is paid twice for the same job), while every other master
 * of the order's lines keeps his commission by the shares. Decided by Slava 27.11.2026: on a wrap with
 * a wash he wrote the wrapper's salary by hand, and the washer's 35 % silently became 0 — the old
 * «any PAY row ⇒ the whole order manual» rule (19.11) read his one row as «I wrote everyone».
 */
export function orderPayByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
  payRows: PayRow[],
): Map<string, { works: Prisma.Decimal; commission: Prisma.Decimal }> {
  const out = commissionByMaster(items, orderMasterId);
  for (const r of payRows) out.set(r.userId, { works: out.get(r.userId)?.works ?? ZERO, commission: R2(r.amount) });
  return out;
}

/**
 * The same pay, broken into lines: a person with a PAY row gets ONE line `itemIndex: null` («по расходам
 * заказа») instead of his share lines; everyone else keeps his share lines exactly as without PAY rows.
 */
export function orderPayLinesByMaster(
  items: ItemForCommission[],
  orderMasterId: string | null,
  payRows: PayRow[],
): Map<string, CommissionLine[]> {
  const out = commissionLinesByMaster(items, orderMasterId);
  for (const r of payRows) out.set(r.userId, [{ itemIndex: null, amount: R2(r.amount) }]);
  return out;
}

/**
 * «Осталось студии» по заказу: итог (со скидкой) − материалы склада − зарплаты − плёнка − прочее.
 * May go negative — a job that lost money is a fact the screen must show, not round away.
 */
export function studioLeftOf(v: {
  total: Prisma.Decimal;
  materialsCost: Prisma.Decimal;
  pay: Prisma.Decimal;
  film: Prisma.Decimal;
  other: Prisma.Decimal;
}): Prisma.Decimal {
  return v.total.sub(v.materialsCost).sub(v.pay).sub(v.film).sub(v.other);
}

export type ExpenseForPay = { kind: 'PAY' | 'FILM' | 'OTHER'; userId: string | null; amount: Prisma.Decimal };

/** The «Зарплата» rows of an order — the manual-mode input of `orderPayByMaster`. */
export function payRowsOf(expenses: ExpenseForPay[]): PayRow[] {
  return expenses.filter((e) => e.kind === 'PAY' && e.userId).map((e) => ({ userId: e.userId!, amount: e.amount }));
}

/** Плёнка и прочее заказа — то, что уменьшает «осталось студии», но не платится сотрудникам. */
export function nonPayExpensesOf(expenses: ExpenseForPay[]): { film: Prisma.Decimal; other: Prisma.Decimal } {
  const zero = new Prisma.Decimal(0);
  return {
    film: expenses.filter((e) => e.kind === 'FILM').reduce((s, e) => s.add(e.amount), zero),
    other: expenses.filter((e) => e.kind === 'OTHER').reduce((s, e) => s.add(e.amount), zero),
  };
}
