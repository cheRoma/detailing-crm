import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { getOrderCard } from '@/lib/orders';
import { getPrintRequisites } from '@/lib/settings';
import { readViewer } from '@/lib/session';
import { PrintButton } from '@/app/(app)/invoices/[id]/print/print-button';
import { DOC_TITLES, DocKind, OrderDocument } from './order-document';

export const dynamic = 'force-dynamic'; // бумага для клиента никогда не отдаётся из кеша

/**
 * Бумага, которую клиент уносит с собой: товарный чек или акт выполненных работ, на выбор. Кассовый
 * чек она НЕ заменяет — его студия пробивает на кассе, и наша задача только описать, что сделано и
 * сколько это стоило.
 *
 * OWNER/ADMIN, как и печать счёта: на листе цены, а от мастера деньги скрыты везде.
 */
export default async function OrderPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ doc?: string }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { orderId } = await params;
  const { doc } = await searchParams;
  const kind: DocKind = doc === 'act' ? 'act' : 'receipt';

  let order, requisites;
  try {
    [order, requisites] = await Promise.all([getOrderCard(orderId), getPrintRequisites()]);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const nothingToPrint = order.items.length === 0;
  /**
   * Акт утверждает: «работы выполнены в полном объёме». Пока заказ в работе это неправда, а
   * подписанная неправда — худший вид бумаги (поймано на ревью Codex). Товарного чека это не
   * касается: он говорит, что заказано и сколько стоит, и до расчёта честно печатается как «к оплате».
   */
  const workDone = order.status === 'READY' || order.status === 'DELIVERED';
  const actTooEarly = kind === 'act' && !workDone;

  return (
    <main className="work docprint">
      <div className="iprint-bar noprint">
        <Link href={`/orders/${orderId}`} className="back">
          ← Назад к заказу
        </Link>
        {!nothingToPrint && !actTooEarly && <PrintButton />}
      </div>

      <div className="docprint-tabs noprint">
        {(['receipt', 'act'] as DocKind[]).map((k) => (
          <Link
            key={k}
            href={`/orders/${orderId}/print?doc=${k}`}
            className={`btn small${k === kind ? ' primary' : ''}`}
          >
            {DOC_TITLES[k]}
          </Link>
        ))}
      </div>

      {/* Не блокируем печать, в отличие от счёта: у этой бумаги нет юридической силы, и админ у
          машины должен получить хоть что-то, а не отказ. Предупреждение на бумагу не идёт. */}
      {(!requisites.legalName || !requisites.inn) && (
        <div className="banner stale noprint" role="status">
          <span aria-hidden>!</span>
          <span>Реквизиты студии не заполнены — на бумаге не будет названия и ИНН. Их вводят в «Настройках».</span>
        </div>
      )}

      {nothingToPrint ? (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>В заказе нет работ — печатать нечего.</span>
        </div>
      ) : actTooEarly ? (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            Акт подтверждает, что работы выполнены — его можно печатать, когда заказ станет «Готов».
            Пока машина в работе, распечатайте товарный чек.
          </span>
        </div>
      ) : (
        <OrderDocument order={order} requisites={requisites} kind={kind} />
      )}
    </main>
  );
}
