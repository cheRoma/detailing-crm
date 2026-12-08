import { Prisma } from '@prisma/client';
import { lockSettlement } from '../payroll/settlement-lock';
import { ACTIVE_PAYMENT } from './active-payment';

/** Call after locking the open order, in a separate statement: a payment may have committed
 * while the writer waited. Without an active payment an open order cannot enter a review. */
export async function lockPaidOrderReview(tx: Prisma.TransactionClient, orgId: string, orderId: string) {
  const payment = await tx.payment.findFirst({ where: { orgId, orderId, ...ACTIVE_PAYMENT }, select: { id: true } });
  if (!payment) return false;
  await lockSettlement(tx, orgId, [], 'edit');
  return true;
}
