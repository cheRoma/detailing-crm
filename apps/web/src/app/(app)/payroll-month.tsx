import type { ReactNode } from 'react';
import Link from 'next/link';
import { formatDate, money } from '@/lib/format';
import { ADJUSTMENT_LABELS, ADJUSTMENT_SIGN, formatMonth, shiftMonth, type PayrollMonth } from '@/lib/payroll';

/**
 * Месяц одного человека в деньгах — одна витрина на два экрана: карточку сотрудника (её читает
 * владелец) и «Мои деньги» (её читает мастер про себя).
 *
 * Одна, а не две, по той же причине, по которой на API один расчёт: два экрана про одни и те же
 * деньги неизбежно разойдутся в том, что показывают и как называют. Мастер обязан видеть ровно тот
 * расклад, который видит владелец, — иначе разговор о зарплате начинается со сверки экранов.
 *
 * Здесь НЕТ арифметики. Каждое число пришло из ответа API; витрина только называет их по-русски и
 * расставляет. Кнопки владельца приходят снаружи (`advanceForm`, `payoutForms`), поэтому страница
 * мастера не тянет за собой ни одного действия, которого ему не положено.
 *
 * Штраф стоит отдельной строкой ДАЖЕ КОГДА НОЛЬ: без него «заработал 10 000, получил 3 000, к
 * выплате 6 500» не сходится на экране, и разницу приходится искать. Число, которое нельзя проверить
 * сложением соседних, — то же враньё, только вежливое.
 */

export interface PeriodNav {
  /** «ноябрь 2026» / «17–23 ноября 2026». */
  title: string;
  prevHref: string;
  nextHref: string;
  prevLabel: string;
  nextLabel: string;
  /** Для «За … выданных машин нет»: «ноябрь 2026» / «эту неделю». */
  phrase: string;
  /** «Месяц сведён.» / «Неделя сведена.» */
  settledText: string;
}

export function monthNav(month: string): PeriodNav {
  return {
    title: formatMonth(month),
    prevHref: `?month=${shiftMonth(month, -1)}`,
    nextHref: `?month=${shiftMonth(month, 1)}`,
    prevLabel: 'Предыдущий месяц',
    nextLabel: 'Следующий месяц',
    phrase: formatMonth(month),
    settledText: 'Месяц сведён.',
  };
}

export function PayrollMonthView({
  month,
  period,
  data,
  advanceForm,
  payoutForms,
}: {
  month?: string;
  /** Неделя или любой другой период; без него — месяц `month`. */
  period?: PeriodNav;
  data: PayrollMonth;
  /** Форма «выдал аванс» — только у владельца. */
  advanceForm?: ReactNode;
  /** «Свести месяц» и «отметить выплату» — только у владельца. */
  payoutForms?: ReactNode;
}) {
  const nav = period ?? monthNav(month ?? '');
  const perShift = data.salaryUnit === 'PER_SHIFT';
  // Месяц сведён отрезками: месячных итогов не существует, на их месте прочерки.
  const split = data.basis === 'split';

  return (
    <>
      {/*
        * `fixed` на стрелках — не украшение. Правило `.row > * { flex: 1 1 8rem }` растягивает детей
        * во всю строку, и об этом прямо предупреждает комментарий в `globals.css` над `.segment`:
        * два переключателя в ряду начинают кричать громче главного действия. Здесь без него две
        * стрелки занимали пол-экрана каждая, а месяц терялся между ними.
        */}
      <nav className="row" style={{ gap: '.5rem', alignItems: 'baseline', marginBottom: '.6rem' }}>
        <Link className="btn small fixed" href={nav.prevHref} aria-label={nav.prevLabel}>
          ←
        </Link>
        <strong className="fixed" style={{ minWidth: '9rem', textAlign: 'center' }}>{nav.title}</strong>
        <Link className="btn small fixed" href={nav.nextHref} aria-label={nav.nextLabel}>
          →
        </Link>
      </nav>

      {/*
        * ПРОЧЕРКИ, а не числа, когда месяц сведён отрезками.
        *
        * Соблазн показать месячный пересчёт как «ещё не сведено» велик и ложен: заказы не носят
        * метку свода, поэтому работа, уже оплаченная недельным сводом, попала бы в это число снова —
        * экран сказал бы «не выплачено» про полученные деньги. Подробности читаются в сводах ниже.
        */}
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-l">Заработал</div>
          <div className="kpi-v">{data.earned === null ? '—' : money(data.earned)}</div>
        </div>
        <div className="kpi">
          <div className="kpi-l">Получил авансом</div>
          <div className="kpi-v">{split ? '—' : money(data.advance)}</div>
        </div>
        {/* Ноль показывается намеренно — см. заголовок файла. */}
        <div className="kpi">
          <div className="kpi-l">Штрафы</div>
          <div className="kpi-v">{split ? '—' : money(data.penalty)}</div>
        </div>
        <div className="kpi">
          {/* `payable`, а не `net`: у сведённого месяца пересчёт больше выплаченного на закрытые
              авансы и штрафы, и подписать его «К выплате» значило бы назвать деньгами к выдаче
              число, которого никто не выдаст. */}
          <div className="kpi-l">К выплате</div>
          {/* Прочерк, а не правдоподобное число: при частичном покрытии единой суммы не существует,
              и показать любую значило бы соврать уверенно. */}
          <div className="kpi-v strong">{data.payable === null ? '—' : money(data.payable)}</div>
        </div>
      </div>

      {data.basis === 'payout' && (
        <p className="faint" style={{ marginTop: 0 }}>
          {nav.settledText} Числа выше — те, что вошли в свод, а «К выплате» — его сумма, а не сегодняшний
          пересчёт.
        </p>
      )}

      {data.monthlySalary && (
        <div className="banner stale" role="status" style={{ marginBottom: '.8rem' }} data-testid="monthly-salary-week">
          <span aria-hidden>!</span>
          <span>
            Оклад в месяц неделями не считается — итоги смотрите за месяц. Здесь показаны только работы
            и отметки этой недели.
          </span>
        </div>
      )}

      {data.basis === 'split' && (
        /*
         * Месяц закрыт кусками — недельным сводом или сводом на стыке месяцев. Сложить их и назвать
         * это «к выплате за месяц» нельзя: часть месяца в них не входит, а часть суммы относится к
         * соседнему. Единственный честный ответ — отправить читателя в своды.
         */
        <div className="banner stale" role="status" style={{ marginBottom: '.8rem' }}>
          <span aria-hidden>!</span>
          <span>
            Этот месяц сведён отрезками, а не целиком, поэтому месячных итогов у него нет — суммы
            смотрите в сводах ниже. Работы и отметки под ними показаны как есть: это факты о месяце,
            а не обещание выплаты.
          </span>
        </div>
      )}

      {data.accrualDiffersFromPayout && data.payable !== null && (
        /*
         * Не украшение и не предупреждение «на всякий случай»: расхождение значит, что после
         * сведения в этот месяц добавилась работа. Выплачен свод, а начислено с тех пор больше —
         * и разницу кто-то должен решить, а не обнаружить через полгода.
         *
         * `stale` — существующая роль warn в дизайн-языке; пятый класс баннера тут не нужен.
         */
        <div className="banner stale" role="status" style={{ marginBottom: '.8rem' }}>
          <span aria-hidden>!</span>
          <span>
            После сведения в этом месяце появилась работа. Свод — {money(data.payable)}, а по
            сегодняшнему расчёту вышло бы {money(data.net ?? '0.00')}. Разницу нужно провести отдельно.
          </span>
        </div>
      )}

      {data.adminWork && (
        <section aria-labelledby="admin-work-heading">
          <h3 className="dr-s" id="admin-work-heading">Смены и заказы администратора</h3>
          {data.adminWork.shiftDays.length > 0 ? (
            <p>Выходы ({data.adminWork.shiftDays.length}): {data.adminWork.shiftDays.map(formatDate).join(', ')}.</p>
          ) : (data.trackedShifts || data.manualShiftsBefore) && <p className="faint">В календаре нет отмеченных смен.</p>}
          {perShift && !data.trackedShifts && data.manualShifts != null && (
            <p>Смены по ручному учёту{data.manualShiftsBefore ? ` до ${formatDate(data.manualShiftsBefore)}` : ''}: {data.manualShifts}.</p>
          )}
          {perShift && !split && <p>Фикс за смены: <strong className="tnum">{money(data.salary)}</strong></p>}
          {data.studioProfitPct !== null && (
            <p data-testid="studio-share">
              {Number(data.studioProfitPct).toLocaleString('ru-RU')} % от остатка студии ({money(data.studioLeft ?? '0.00')}):{' '}
              <strong className="tnum">{money(data.studioShare)}</strong>
            </p>
          )}
          {data.studioProfitPct !== null && Number(data.adminWork.legacyBase) !== 0 && (
            <p>Из них по старым заказам без отметки приёмки: {money(data.adminWork.legacyAmount)} с базы {money(data.adminWork.legacyBase)}.</p>
          )}
          {data.adminWork.orders.length === 0 ? (
            <p className="faint">За этот период нет выданных заказов, в которых указан этот администратор.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table aria-label="Заказы администратора">
                <thead>
                  <tr>
                    <th scope="col">Заказ</th><th scope="col">Выдан</th>
                    <th scope="col" className="num">Осталось студии</th><th scope="col" className="num">Начислено</th>
                  </tr>
                </thead>
                <tbody>
                  {data.adminWork.orders.map((o) => (
                    <tr key={o.id}>
                      <td><Link href={`/orders/${o.id}`}>Заказ № {o.id.slice(-6)}</Link></td>
                      <td className="tnum">{formatDate(o.day)}</td>
                      <td className="num">
                        <details>
                          <summary>{money(o.base)}</summary>
                          <dl>
                            <dt>Стоимость заказа</dt><dd>{money(o.total)}</dd>
                            <dt>Материалы</dt><dd>{money(o.materialsCost)}</dd>
                            <dt>Оплата работ</dt><dd>{money(o.pay)}</dd>
                            <dt>Плёнка</dt><dd>{money(o.film)}</dd>
                            <dt>Прочее</dt><dd>{money(o.other)}</dd>
                          </dl>
                        </details>
                      </td>
                      <td className="num">{money(o.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {!data.adminWork && data.studioProfitPct !== null && (
        <p style={{ marginTop: 0 }} data-testid="studio-share">
          {Number(data.studioProfitPct).toLocaleString('ru-RU')} % от того, что осталось студии (
          {money(data.studioLeft ?? '0.00')}) — <strong className="tnum">{money(data.studioShare)}</strong>. Входит в
          «Заработал».
        </p>
      )}

      {perShift && data.manualShiftsBefore && data.manualShifts == null && (
        <p className="faint">Пока учтены только выходы из календаря. Для сведения укажите смены до {formatDate(data.manualShiftsBefore)}.</p>
      )}
      {perShift && !data.trackedShifts && !data.manualShiftsBefore && data.shiftsCount == null && (
        <p className="faint" style={{ marginTop: 0 }}>
          Оплата за смену, а числа смен система не знает — графика работы в ней нет. Пока смены не
          указаны, оклад здесь считается нулевым, и «Заработал» без него неполон.
        </p>
      )}
      {perShift && !data.adminWork && data.shiftsCount != null && (
        <p className="faint" style={{ marginTop: 0 }}>
          Оклад посчитан по {data.shiftsCount} сменам — тем же, что уйдут в свод.
        </p>
      )}

      {(!data.adminWork || data.lines.length > 0) && <h3 className="dr-s">За что начислено</h3>}
      {data.lines.some((l) => formatDate(l.workedAt) !== formatDate(l.deliveredAt)) && (
        <p className="faint" style={{ marginTop: 0 }}>
          Работа считается в тот день, когда машину выдали. Если выдали позже, под датой выдачи
          написан день самой работы.
        </p>
      )}
      {data.lines.length === 0 ? (
        /*
         * Не пустота, а объяснение. На стенде ноль выданных заказов за всю его жизнь: без этой фразы
         * владелец увидит нули и решит, что сломано.
         */
        !data.adminWork && <p className="faint">
          За {nav.phrase} выданных машин нет. Деньги начисляются, когда заказ переходит в
          «Выдан», а не в «Готов».
        </p>
      ) : (
        <PayrollWorks data={data} totalLabel={split ? 'Итого за работы месяца' : 'Итого за работы'} />
      )}

      <PayrollAdjustments data={data} empty={`За ${nav.phrase} ничего не отмечено.`} />
      {advanceForm}
      <PayrollPayouts data={data} empty="Месяц ещё не сведён." />
      {payoutForms}
    </>
  );
}

export function PayrollWorks({ data, totalLabel }: {
  data: Pick<PayrollMonth, 'lines' | 'commission'>; totalLabel: string;
}) {
  return (
    <table className="payroll-works">
      <thead>
        <tr>
          <th scope="col">Выдан</th><th scope="col">Машина</th><th scope="col">Работа</th>
          <th scope="col" className="right">Начислено</th>
        </tr>
      </thead>
      <tbody>
        {data.lines.map((line, i) => {
          const vehicle = line.plate ?? (line.vehicle || 'без номера');
          const worked = formatDate(line.workedAt);
          const delivered = formatDate(line.deliveredAt);
          return (
            <tr key={`${line.orderId}-${i}`}>
              <td className="tnum">
                {delivered}
                {worked !== delivered && (
                  <small className="faint" style={{ display: 'block' }}>работа {worked.slice(0, 5)}</small>
                )}
              </td>
              <td>{line.canOpenOrder ? <Link href={`/orders/${line.orderId}`}>{vehicle}</Link> : vehicle}</td>
              <td>{line.serviceName}</td>
              <td className="num">{money(line.amount)}</td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={3}><strong>{totalLabel}</strong></td>
          <td className="num"><strong>{money(data.commission)}</strong></td>
        </tr>
      </tfoot>
    </table>
  );
}

export function PayrollAdjustments({ data, empty }: { data: Pick<PayrollMonth, 'adjustments'>; empty: string }) {
  return (
    <>
      <h3 className="dr-s">Авансы, премии, штрафы</h3>
      {data.adjustments.length === 0 ? (
        <p className="faint">{empty}</p>
      ) : (
        <ul className="plain">
          {data.adjustments.map((a) => (
            <li key={a.id} style={{ display: 'flex', gap: '.6rem', alignItems: 'baseline' }}>
              <strong>{ADJUSTMENT_LABELS[a.type]}</strong>
              <span className="num">
                {ADJUSTMENT_SIGN[a.type] < 0 ? '−' : '+'}
                {money(a.amount)}
              </span>
              <span className="faint tnum">{formatDate(a.createdAt)}</span>
              {a.note && <span className="faint">{a.note}</span>}
              {!a.counted && (
                <span className="faint" style={{ marginLeft: 'auto' }}>
                  уже в своде
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function PayrollPayouts({ data, empty }: { data: Pick<PayrollMonth, 'settledPayouts'>; empty: string }) {
  return (
    <>
      <h3 className="dr-s">Своды</h3>
      {data.settledPayouts.length === 0 ? (
        <p className="faint">{empty}</p>
      ) : (
        <ul className="plain">
          {data.settledPayouts.map((p) => (
            <li key={p.id} style={{ display: 'flex', gap: '.6rem', alignItems: 'baseline' }}>
              <span className="tnum">
                {formatDate(`${p.periodStart}T00:00:00.000Z`)} — {formatDate(`${p.periodEnd}T00:00:00.000Z`)}
              </span>
              <span>
                начислено <span className="num">{money(p.accrued)}</span>
              </span>
              {p.status === 'PAID' ? (
                <span className="faint">
                  выдано <span className="num">{money(p.paid)}</span>
                  {p.paidAt ? `, ${formatDate(p.paidAt)}` : ''}
                </span>
              ) : (
                <span className="faint">ещё не выдан</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
