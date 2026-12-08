import { OrderStatus, Prisma } from '@prisma/client';


export async function deleteBlocker(
  db: Prisma.TransactionClient,
  orderId: string,
  status: OrderStatus,
): Promise<string | null> {
  if (status === 'DELIVERED') return 'заказ выдан';
  if (status === 'READY') return 'заказ уже готов';
  const [row] = await db.$queryRaw<
    Array<{
      payments: boolean;
      loyalty: boolean;
      acts: boolean;
      invoice: boolean;
      stock: boolean;
      materials: boolean;
      photos: boolean;
      expenses: boolean;
      payroll: boolean;
      washes: boolean;
    }>
  >`
    SELECT
      EXISTS (SELECT 1 FROM payments WHERE order_id = ${orderId})            AS payments,
      EXISTS (SELECT 1 FROM loyalty_entries WHERE order_id = ${orderId})     AS loyalty,
      EXISTS (SELECT 1 FROM acceptance_acts WHERE order_id = ${orderId})     AS acts,
      EXISTS (SELECT 1 FROM invoice_lines WHERE order_id = ${orderId})       AS invoice,
      EXISTS (SELECT 1 FROM stock_moves WHERE order_id = ${orderId})         AS stock,
      EXISTS (SELECT 1 FROM order_materials WHERE order_id = ${orderId})     AS materials,
      EXISTS (SELECT 1 FROM photos WHERE order_id = ${orderId})              AS photos,
      EXISTS (SELECT 1 FROM order_expenses WHERE order_id = ${orderId})      AS expenses,
      EXISTS (SELECT 1 FROM payroll_adjustments WHERE order_id = ${orderId}) AS payroll,
      EXISTS (SELECT 1 FROM included_washes WHERE order_id = ${orderId})     AS washes`;
  if (row.payments) return 'по заказу есть оплата';
  if (row.loyalty) return 'по заказу есть бонусные операции';
  if (row.acts) return 'есть акт приёмки';
  if (row.invoice) return 'заказ в счёте';
  if (row.stock || row.materials) return 'по заказу выданы материалы';
  if (row.photos) return 'есть фото';
  if (row.expenses) return 'есть расходы по заказу';
  if (row.payroll) return 'есть корректировки зарплаты';
  if (row.washes) return 'в заказе отмечена выполненная мойка';
  return null;
}

/** Запись закончилась ничем — её заказ больше не держит. */
export const isEndedBooking = (status: string): boolean => status === 'CANCELLED' || status === 'NO_SHOW';
