import Link from 'next/link';
import { formatDate, formatMoment, money } from '@/lib/format';
import type { PayrollReview, StatementRange } from '@/lib/payroll-statement';
import { reconcile } from './actions';
import { ReviewControls } from './review-controls';
import styles from '../statement.module.css';

export function PayrollReviews({ id, range, returnParams, reviews }: {
  id: string; range: StatementRange; returnParams: Record<string, string>; reviews: PayrollReview[];
}) {
  if (!reviews.length) return null;
  return (
    <section className={`card ${styles.reviews}`} id="reviews" aria-labelledby="review-title">
      <div className="card-b">
        <h2 className="dr-s" id="review-title">Спорные работы</h2>
        <p>Решение по работе действует для всех, кто за неё получает зарплату.</p>
        {reviews.map(({ key, version, kind, closed, orders }) => (
          <article key={`${key}:${version}`} className={styles.review}>
            <h3>{kind === 'duplicate' ? 'Возможный дубль работы' : 'Заказ оплачен, выдача не отмечена'}</h3>
            <ul className={styles.orders}>
              {orders.map(order => (
                <li key={`${order.id}:${order.itemId}`}>
                  <Link prefetch={false} href={`/orders/${encodeURIComponent(order.id)}`}>Заказ № {order.id.slice(-6)}</Link>
                  {' · '}{order.vehicle} · {order.service}
                  <small className={styles.note}>
                    Визит: {formatMoment(order.visitAt)} МСК{order.cancelled && ' · запись отменена'}.
                    {' '}{order.deliveredAt ? `Выдача: ${formatMoment(order.deliveredAt)} МСК.` : 'Выдачи в заказе нет.'}
                  </small>
                  {order.currentlyExcluded ? 'Уже исключено из расчёта. Сумма при возврате позиции'
                    : kind === 'duplicate' ? 'Доля сотрудника, которая зависит от этой позиции' : 'Ожидается при выдаче'}:{' '}
                  <strong className="num">{money(order.amount)}</strong>
                  {order.conditionalAmount && (
                    <small className={styles.note}>
                      Если исключить все спорные работы этого заказа, начисление изменится на {money(order.conditionalAmount)}.
                      Это сумма за весь заказ.
                    </small>
                  )}
                  {kind === 'duplicate' && order.closedFor?.length > 0 && (
                    <div className="banner stale">
                      <div>
                        {order.currentlyExcluded ? 'Если вернуть эту работу в зарплату' : 'Если исключить эту работу'},
                        {' '}сравните новый расчёт с закрытым сводом. На сколько изменится расчёт:
                        <ul>
                          {order.closedFor.map(({ name, amount, from, to }, index) => (
                            <li key={`${name}:${from}:${index}`}>
                              {name} · {formatDate(from)} — {formatDate(to)} · <strong>{money(amount)}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {closed && <p className="faint">Закрытые своды не изменятся. Автоматического списания не будет.</p>}
            <form action={reconcile.bind(null, id, range, returnParams, { key, version })}>
              <ReviewControls>
                {kind === 'duplicate' ? (
                  <>
                    <details>
                      <summary className="btn small">Одна работа</summary>
                      <fieldset className={styles.choice}>
                        <legend>Какую работу оставить в расчёте?</legend>
                        {orders.map(order => order.itemId !== null && (
                          <label key={order.itemId}>
                            <input type="radio" name="keepItemId" value={order.itemId} required />
                            Заказ № {order.id.slice(-6)} · {order.service}{order.cancelled && ' · запись отменена'}
                          </label>
                        ))}
                        <button className="btn small" name="decision" value="keep">Оставить выбранную работу</button>
                      </fieldset>
                    </details>
                    <button className="btn small" name="decision" value="both" formNoValidate>Две разные работы</button>
                  </>
                ) : (
                  <>
                    <p className="faint">Эта сумма ещё не начислена. Если машину выдали, отметьте выдачу в заказе.</p>
                    {orders[0] && <Link className="btn small" prefetch={false} href={`/orders/${encodeURIComponent(orders[0].id)}#hand-back`}>Машину выдали</Link>}
                    <button className="btn small" name="decision" value="working">Ещё в работе</button>
                    <small className={styles.note}>Если машина ещё в работе, этот период можно свести без неё. Начисление появится в периоде выдачи.</small>
                  </>
                )}
              </ReviewControls>
            </form>
          </article>
        ))}
      </div>
    </section>
  );
}
