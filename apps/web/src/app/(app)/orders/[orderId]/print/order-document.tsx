import { formatDate, fromCents, money, orderTotal, paidCents, remainingCents, toCents } from '@/lib/format';
import type { InvoiceIssuerRequisites } from '@/lib/invoices';
import { OrderCard, PAYMENT_LABELS, carOf } from '@/lib/orders';

/** Какая из двух бумаг. Отличаются они ТОЛЬКО подвалом — тело одно и то же. */
export type DocKind = 'receipt' | 'act';

export const DOC_TITLES: Record<DocKind, string> = {
  receipt: 'Товарный чек',
  act: 'Акт выполненных работ',
};

/**
 * «Заказ от 26 июля 2026, № …a1b2c3». Человекочитаемого номера у заказа нет (`Order.id` — cuid), и
 * заводить сквозную нумерацию ради бумаги мы не стали: это второй счётчик, который придётся
 * объяснять, защищать от дырок и объяснять снова при первом же удалённом заказе. Даты и хвоста id
 * хватает, чтобы найти заказ в системе, а именно за этим номер на бумаге и нужен.
 */
function documentSubject(order: OrderCard): string {
  return `Заказ от ${formatDate(order.createdAt)}, № …${order.id.slice(-6)}`;
}

/** Сумма одной строки. Через `orderTotal`, а не `price * qty` числами: деньги в этом проекте не
    становятся float по дороге к глазам человека — это прямо записанный закон. */
const lineTotal = (line: { price: string; qty: number }): string =>
  orderTotal({ discountAmount: '0', items: [line] });

/**
 * «Оплачено наличными» — творительный падеж, которого в `PAYMENT_LABELS` нет и быть не может: там
 * именительный, потому что те подписи стоят в выпадающем списке («Наличные», «Карта»). Склеить их с
 * глаголом нельзя — получается «Оплачено наличные», ровно это и напечаталось в первом прогоне теста.
 *
 * Способ оплаты, которого здесь нет (появится пятый), не потеряется: фолбэк ставит именительный в
 * кавычках — фраза прочтётся чуть суше, но останется верной и назовёт способ.
 */
const PAID_WITH: Record<string, string> = {
  CASH: 'наличными',
  CARD: 'картой',
  TRANSFER: 'переводом',
  SBP_QR: 'через СБП',
};

const paidWith = (method: string): string => PAID_WITH[method] ?? `способом «${PAYMENT_LABELS[method] ?? method}»`;

export function OrderDocument({
  order,
  requisites,
  kind,
}: {
  order: OrderCard;
  requisites: InvoiceIssuerRequisites;
  kind: DocKind;
}) {
  const total = orderTotal(order);
  const bonus = toCents(order.bonusRedeemed ?? '0');
  const remaining = remainingCents(order);

  return (
    <article className="docprint-doc">
      <header className="docprint-head">
        <h1>{DOC_TITLES[kind]}</h1>
        <p className="muted" style={{ marginTop: '.2rem' }}>
          {documentSubject(order)}
        </p>
      </header>

      <dl className="props">
        <dt>Исполнитель</dt>
        <dd>
          {requisites.legalName ?? '—'}
          {requisites.inn ? `, ИНН ${requisites.inn}` : ''}
          {requisites.ogrn ? `, ОГРН ${requisites.ogrn}` : ''}
        </dd>
        {requisites.legalAddress && (
          <>
            <dt>Адрес</dt>
            <dd>{requisites.legalAddress}</dd>
          </>
        )}

        <dt>Заказчик</dt>
        <dd>{order.client.name}</dd>

        <dt>Машина</dt>
        <dd>
          {carOf(order)}
          {order.vehicle.plate ? ` · ${order.vehicle.plate}` : ''}
        </dd>
      </dl>

      <table className="tbl" style={{ marginTop: '1rem' }}>
        <thead>
          <tr>
            <th>Работа</th>
            <th className="num">Кол-во</th>
            <th className="num">Цена</th>
            <th className="num">Сумма</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((i) => (
            <tr key={i.id}>
              <td>{i.service.name}</td>
              <td className="num">{i.qty}</td>
              <td className="num">{money(i.price)}</td>
              <td className="num">{money(lineTotal(i))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {Number(order.discountAmount) > 0 && (
        <p className="num" style={{ marginTop: '.6rem' }}>
          Скидка: {money(order.discountAmount)}
        </p>
      )}
      <p className="num strong" style={{ marginTop: '.4rem', fontSize: '16px' }}>
        Итого: {money(total)}
      </p>

      {/* Факт, а не обещание: что реально принято и чем. Платежей может быть несколько — тогда строка
          на каждый, а под ними ОСТАТОК, если заплачено не всё: без него бумага с частичной оплатой
          выглядела как полностью закрытая (поймано на ревью Codex — лист противоречил карточке).
          Остаток считается теми же `toCents`, что и на карточке заказа, а не своей арифметикой. */}
      {order.settlement === 'COMPANY_ACCOUNT' ? (
        <p style={{ margin: '.2rem 0 0' }}>Оплата по счёту (безналичный расчёт с организацией).</p>
      ) : order.payments.length > 0 || bonus > 0n ? (
        <>
          {order.payments.map((p) => (
            <p key={p.id} style={{ margin: '.2rem 0 0' }}>
              Оплачено {paidWith(p.method)}: {money(p.amount)}
            </p>
          ))}
          {bonus > 0n && (
            <>
              <p>Списано бонусами: {money(fromCents(bonus))}</p>
              <p>Принято деньгами: {money(fromCents(paidCents(order.payments)))}</p>
            </>
          )}
          {(remaining > 0n || bonus > 0n) && (
            <p className="strong" style={{ margin: '.2rem 0 0' }}>
              Остаток к оплате: {money(fromCents(remaining))}
            </p>
          )}
        </>
      ) : (
        <p style={{ margin: '.2rem 0 0' }}>К оплате: {money(total)}</p>
      )}

      {kind === 'act' && (
        <>
          <p className="docprint-note">
            Работы выполнены в полном объёме. Претензий по объёму, качеству и срокам не имею.
          </p>
          <div className="iprint-sign">
            <div className="iprint-sign-row">
              <span>Исполнитель</span>
              <span className="iprint-sign-line" />
            </div>
            <div className="iprint-sign-row">
              <span>Заказчик</span>
              <span className="iprint-sign-line" />
            </div>
          </div>
        </>
      )}
    </article>
  );
}
