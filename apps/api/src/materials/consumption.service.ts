import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { notFoundWithCode } from '../common/coded-exception';
import { MATERIAL_CODES } from './material-error-codes';

const ZERO = new Prisma.Decimal(0);
/** Decimal → string, never «-0»: a negated zero would print as a minus on the screen. */
const str = (d: Prisma.Decimal) => (d.isZero() ? '0' : d.toString());
const round2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

type Head = {
  materialId: string;
  name: string;
  unit: string;
  packSize: string | null;
  packUnit: string | null;
};
export type ConsumptionRow = Head & {
  consumed: string;
  cost: string;
  since: string | null;
};
export type SurplusRow = Head & { qty: string; since: string | null };
export type OpeningRow = Head & { qty: string };

/**
 * «Сколько химии ушло» — between two stock-takes, read from the moves, not computed beside them.
 *
 * On the shelf nothing writes off between counts except a person (manual adjust); intakes only add. So
 * everything in a material's window that is NOT an intake — ADJUST and WRITE_OFF — is what was spent:
 * the count's own ADJUST plus any adjust in between. Valued at each move's own unit price (the average at
 * that moment), so the roubles do not change when a later purchase moves the average.
 *
 * Signs differ by type, as in `reconcile`: ADJUST carries its own sign, WRITE_OFF is stored POSITIVE and
 * subtracts. Summed raw, a delivery write-off would read as a find and land in «surplus».
 *
 * The roubles follow the quantity, never the other way round: net zero is «0 ₽», and a net minus is valued
 * at no less than zero. A plus at one average and a minus at another can leave a residue of the price
 * difference — that is a revaluation, not something that was spent.
 *
 * The window is per material: from ITS previous count to this one. An item skipped last week is measured
 * across two weeks and says so (`since`). A material counted for the first time is an opening balance —
 * there is no «before» to subtract from, and an intake before the first count is not a starting point.
 * A net PLUS is not negative consumption: it means an intake was not recorded, and it is shown apart so
 * that it cannot quietly shrink the total.
 *
 * Moves that belong to ANOTHER session never enter the window: only this session's own (`countId = S`)
 * and the unattached ones (manual adjusts) in the HALF-OPEN interval (previous count; this count] — after
 * the previous stamp, up to and including this one. Half-open on both reports' sides means every move
 * lands in exactly one report, even one stamped at the very millisecond of a session. That is what keeps
 * a report stable when later sessions are added.
 */
@Injectable()
export class ConsumptionService {
  constructor(private readonly prisma: PrismaService) {}

  /** At most 52 — about a year of weekly counts; an older session is still reachable by `?count=`. */
  async counts(orgId: string) {
    const rows = await this.prisma.stockCount.findMany({
      where: { orgId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 52,
      select: {
        id: true,
        createdAt: true,
        user: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      userName: r.user.name,
      lines: r._count.lines,
    }));
  }

  async consumption(orgId: string, countId?: string) {
    const count = countId
      ? await this.prisma.stockCount.findFirst({
          where: { id: countId, orgId },
        })
      : await this.prisma.stockCount.findFirst({
          where: { orgId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
    if (countId && !count) throw notFoundWithCode('Stock count not found', MATERIAL_CODES.NOT_FOUND);
    if (!count)
      return {
        count: null,
        prev: null,
        orders: 0,
        totalCost: '0',
        rows: [],
        surplus: [],
        opening: [],
      };

    // «Before» is strictly earlier in time; the id only makes the pick deterministic among equals.
    const prev = await this.prisma.stockCount.findFirst({
      where: { orgId, createdAt: { lt: count.createdAt } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const lines = await this.prisma.stockCountLine.findMany({
      where: { countId: count.id },
      include: {
        material: {
          select: {
            id: true,
            name: true,
            unit: true,
            packSize: true,
            packUnit: true,
          },
        },
      },
      orderBy: { material: { name: 'asc' } },
    });
    const materialIds = lines.map((l) => l.materialId);

    // Each material's latest line in an EARLIER session of this org — one query for all of them.
    const befores = materialIds.length
      ? await this.prisma.$queryRaw<Array<{ materialId: string; countId: string; createdAt: Date }>>`
          SELECT DISTINCT ON (l.material_id) l.material_id AS "materialId", c.id AS "countId", c.created_at AS "createdAt"
          FROM stock_count_lines l
          JOIN stock_counts c ON c.id = l.count_id
          WHERE c.org_id = ${orgId}
            AND c.created_at < ${count.createdAt}
            AND l.material_id IN (${Prisma.join(materialIds)})
          ORDER BY l.material_id, c.created_at DESC, c.id DESC`
      : [];
    const beforeOf = new Map(befores.map((b) => [b.materialId, b]));

    // All window moves in one read: this session's own, plus unattached ones after the EARLIEST «before».
    // Each material's own lower bound is applied below.
    const earliest = befores.reduce<Date | null>((min, b) => (!min || b.createdAt < min ? b.createdAt : min), null);
    const measured = befores.map((b) => b.materialId);
    const moves = measured.length
      ? await this.prisma.stockMove.findMany({
          where: {
            materialId: { in: measured },
            material: { orgId },
            type: { in: ['ADJUST', 'WRITE_OFF'] },
            OR: [
              { countId: count.id },
              {
                countId: null,
                // (before; S] — the upper bound is inclusive, the lower one (per material, below) is not.
                createdAt: { gt: earliest!, lte: count.createdAt },
              },
            ],
          },
          select: {
            materialId: true,
            countId: true,
            createdAt: true,
            type: true,
            qty: true,
            unitPrice: true,
          },
        })
      : [];

    const rows: ConsumptionRow[] = [];
    const surplus: SurplusRow[] = [];
    const opening: OpeningRow[] = [];
    let total = ZERO;

    for (const line of lines) {
      const m = line.material;
      const head: Head = {
        materialId: m.id,
        name: m.name,
        unit: m.unit,
        packSize: m.packSize ? str(m.packSize) : null,
        packUnit: m.packUnit,
      };
      const before = beforeOf.get(m.id);
      if (!before) {
        opening.push({ ...head, qty: str(line.qty) });
        continue;
      }
      const mine = moves.filter(
        (x) =>
          x.materialId === m.id && (x.countId === count.id || (x.countId === null && x.createdAt > before.createdAt)),
      );
      const signed = mine.map((x) => ({
        qty: x.type === 'WRITE_OFF' ? x.qty.neg() : x.qty,
        unitPrice: x.unitPrice,
      }));
      const net = signed.reduce((s, x) => s.add(x.qty), ZERO);
      const value = signed.reduce((s, x) => s.add(x.qty.mul(x.unitPrice)), ZERO);
      const since = prev && before.countId !== prev.id ? before.createdAt.toISOString() : null;
      if (net.gt(0)) {
        surplus.push({ ...head, qty: str(net), since });
      } else {
        const cost = net.isZero() || value.gte(0) ? ZERO : round2(value.neg());
        total = total.add(cost);
        rows.push({
          ...head,
          consumed: str(net.neg()),
          cost: str(cost),
          since,
        });
      }
    }

    const orders = prev
      ? await this.prisma.order.count({
          where: {
            orgId,
            createdAt: { gte: prev.createdAt, lt: count.createdAt },
          },
        })
      : 0;

    return {
      count: { id: count.id, createdAt: count.createdAt },
      prev: prev ? { id: prev.id, createdAt: prev.createdAt } : null,
      orders,
      totalCost: str(total),
      rows,
      surplus,
      opening,
    };
  }
}
