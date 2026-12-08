import { Prisma } from '@prisma/client';
import { ACTIVE_PAYMENT } from '../orders/active-payment';
import { orderTotals } from '../orders/order-math';
import { netPaid, twinCandidateWhere, twinWindow, visitAnchor } from '../orders/paid-twins';
import { visitDay } from '../orders/visit';

type PaidOrder = { id: string; day: string; paid: string };
type OrderChecks = {
  paidPairs: Array<{ first: PaidOrder; second: PaidOrder }>;
  fullDiscounts: Array<{ id: string; day: string; discount: string; pay: string }>;
};

const visitSelect = { id: true, vehicleId: true, createdAt: true, bookings: { select: { startsAt: true } } } as const;

export async function payrollOrderChecks(
  db: Prisma.TransactionClient, orgId: string, lines: Array<{ orderId: string; amount: string }>,
): Promise<OrderChecks> {
  const result: OrderChecks = { paidPairs: [], fullDiscounts: [] };
  if (!lines.length) return result;

  // These lines already reflect the employee's manual PAY, frozen rates and per-order rounding.
  const payByOrder = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    const pay = payByOrder.get(line.orderId) ?? new Prisma.Decimal(0);
    payByOrder.set(line.orderId, pay.add(line.amount));
  }
  const orders = await db.order.findMany({
    where: { orgId, id: { in: [...payByOrder.keys()] } },
    select: { ...visitSelect, discountAmount: true, items: { select: { price: true, qty: true } } },
    orderBy: { id: 'asc' },
  });
  const windows = new Map<string, { range: ReturnType<typeof twinWindow>; vehicles: Set<string> }>();
  for (const order of orders) {
    const visit = visitDay(visitAnchor(order));
    const window = windows.get(visit.day) ?? { range: twinWindow(visit), vehicles: new Set<string>() };
    window.vehicles.add(order.vehicleId);
    windows.set(visit.day, window);
    const pay = payByOrder.get(order.id)!;
    const { worksTotal, total } = orderTotals(order.items, order.discountAmount);
    if (worksTotal.gt(0) && total.isZero() && pay.gt(0)) {
      result.fullDiscounts.push({ id: order.id, day: visit.day, discount: order.discountAmount.toFixed(2), pay: pay.toFixed(2) });
    }
  }

  // Read both ends' active payments together. A counterpart need not be delivered or belong to the payroll week.
  const candidates = await db.order.findMany({
    where: {
      orgId, payments: { some: ACTIVE_PAYMENT },
      OR: Array.from(windows.values(), ({ range, vehicles }) => ({
        vehicleId: { in: [...vehicles] }, ...twinCandidateWhere(range),
      })),
    },
    select: { ...visitSelect, payments: { where: ACTIVE_PAYMENT, select: { amount: true } } },
    orderBy: { vehicleId: 'asc' },
  });
  const byVehicle = new Map<string, Array<{ anchor: Date; until: Date; order: PaidOrder }>>();
  for (const candidate of candidates) {
    const paid = netPaid(candidate.payments);
    if (!paid.gt(0)) continue;
    const anchor = visitAnchor(candidate);
    const visit = visitDay(anchor);
    const visits = byVehicle.get(candidate.vehicleId) ?? [];
    visits.push({ anchor, until: twinWindow(visit).lt, order: { id: candidate.id, day: visit.day, paid: paid.toFixed(2) } });
    byVehicle.set(candidate.vehicleId, visits);
  }
  for (const visits of byVehicle.values()) {
    visits.sort((a, b) => a.anchor.getTime() - b.anchor.getTime() || a.order.id.localeCompare(b.order.id));
    for (let i = 0; i < visits.length; i++) {
      const first = visits[i];
      for (let j = i + 1; j < visits.length && visits[j].anchor < first.until; j++) {
        const second = visits[j];
        if (payByOrder.has(first.order.id) || payByOrder.has(second.order.id)) {
          result.paidPairs.push({ first: first.order, second: second.order });
        }
      }
    }
  }
  return result;
}
