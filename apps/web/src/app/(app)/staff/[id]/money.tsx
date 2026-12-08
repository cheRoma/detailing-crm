import Link from 'next/link';
import { formatDate, money } from '@/lib/format';
import {
  currentMonth,
  formatMonth,
  formatWeek,
  lastWeek,
  MAX_SHIFTS,
  MAX_WEEK_SHIFTS,
  shiftWeek,
  weekOf,
  type PayrollMonth,
  type PayrollOrderChecks,
} from '@/lib/payroll';
import { PayrollMonthView } from '../../payroll-month';
import { addAdvance, closeMonth, closeWeek, payPayout } from './actions';

function manualShiftInput(data: PayrollMonth, period: 'month' | 'week', value: string) {
  if (data.trackedShifts || data.salaryUnit !== 'PER_SHIFT') return { count: null, missing: false, field: null };
  const start = period === 'week' ? value : `${value}-01`;
  const cutoff = data.manualShiftsBefore;
  const periodMax = period === 'week' ? MAX_WEEK_SHIFTS : MAX_SHIFTS;
  const max = cutoff ? (Date.parse(cutoff) - Date.parse(start)) / 86_400_000 : periodMax;
  const count = cutoff ? data.manualShifts ?? null : data.shiftsCount;
  const label = cutoff ? `Смен до ${formatDate(cutoff)}` : `Смен за ${period === 'week' ? 'неделю' : 'месяц'}`;
  const field = count == null ? (
    <form method="get" className="row" style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}>
      <input type="hidden" name={period} value={value} />
      <label className="fixed" style={{ flex: '0 1 12rem' }}>
        {label}
        <input name="shifts" type="number" min={0} max={max} inputMode="numeric" required />
        <small className="faint">{cutoff ? 'Выходы с этой даты уже учтены по календарю.' : 'Система их не считает — введите сами.'}</small>
      </label>
      <button className="btn small fixed" type="submit">Пересчитать</button>
    </form>
  ) : (
    <p className="faint" style={{ marginTop: '.6rem' }}>
      {label}: <span className="num">{count}</span>{' '}
      <Link href={`?${period}=${value}`}>изменить</Link>
    </p>
  );
  return { count, missing: count == null, field };
}

/**
 * Деньги сотрудника в его карточке — та же витрина, что видит про себя мастер, плюс кнопки владельца.
 *
 * Витрина общая намеренно (`PayrollMonthView`): владелец и мастер обязаны видеть ОДИН расклад, иначе
 * разговор о зарплате начинается со сверки двух экранов. Здесь добавляются только действия — аванс,
 * свод, отметка выплаты, — и ни одно из них ничего не складывает.
 */
export function MoneySection({
  userId,
  month,
  data,
}: {
  userId: string;
  month: string;
  data: PayrollMonth;
}) {
  const openPayout = data.settledPayouts.find((p) => p.status === 'OPEN');
  const manual = manualShiftInput(data, 'month', month);
  /**
   * Аванс записывается СЕГОДНЯШНИМ днём — у API нет поля даты, он ставит `now()`. Значит в чужом
   * месяце форме места нет: владелец, листающий июнь, отметил бы аванс, тот лёг бы в июль, а возврат
   * на страницу вернул бы его в июнь, где аванса не видно. Выглядело бы как потерянная запись, а на
   * деле деньги ушли в другой месяц. Задним числом авансы здесь не заводятся сознательно: это
   * движение денег через, возможно, уже сведённый период.
   */
  const isCurrentMonth = month === currentMonth();
  /**
   * Незакончённый месяц не сводят.
   *
   * `close-month` выписывает свод по 31-е включительно. Сведи владелец июль 28-го — работа,
   * выданная 29–31-го, окажется вне свода, а второй свод на июль уже не выписать: он пересечётся с
   * первым. Деньги останутся видны только как расхождение, которое надо разбирать руками. Кнопки
   * поэтому просто нет, пока месяц идёт.
   *
   * The month endpoint checks this too. An early settlement uses explicit dates.
   */
  const monthIsOver = month < currentMonth();

  return (
    <section className="card" style={{ marginBottom: '1rem' }} aria-label="Деньги">
      <div className="card-b">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h2 className="dr-s">Деньги</h2>
          <Link className="fixed" href={`?week=${lastWeek()}`}>
            По неделям
          </Link>
        </div>

        <PayrollMonthView
          month={month}
          data={data}
          advanceForm={
            isCurrentMonth ? (
              <form
                action={addAdvance.bind(null, userId, month)}
                className="row"
                style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
              >
                <label className="fixed" style={{ flex: '0 1 9rem' }}>
                  Выдал аванс, ₽
                  <input name="amount" inputMode="decimal" required />
                </label>
                <label style={{ flex: '1 1 12rem' }}>
                  За что / когда
                  <input name="note" maxLength={500} />
                </label>
                <button className="btn fixed" type="submit">
                  Отметить аванс
                </button>
              </form>
            ) : (
              <p className="faint" style={{ marginTop: '.6rem' }}>
                Аванс записывается сегодняшним днём, поэтому отметить его можно только в текущем
                месяце — {formatMonth(currentMonth())}. Здесь показано то, что уже записано.
              </p>
            )
          }
          payoutForms={
            <>
              {/*
                * Смены задаются ДО сведения и обычной ссылкой-перезагрузкой, а не полем внутри
                * формы «Свести». Иначе получилось бы два числа на одну величину: витрина считала бы
                * по нулю смен, а необратимое сведение — по введённому, и владелец увидел бы одно, а
                * выплатил другое. Здесь оно одно и лежит в адресе страницы.
                */}
              {/*
                * Поле смен ИСЧЕЗАЕТ, как только число применено, и на его месте встаёт само число со
                * ссылкой «изменить». Пока поле оставалось редактируемым рядом с «Свести», владелец
                * мог вписать 15, не нажать «Пересчитать» и свести по 12: видимое число и уходящее
                * разошлись бы, а разошлись бы они в деньгах. Редактируемого поля рядом с необратимой
                * кнопкой просто не существует.
                */}
              {data.coverage === 'none' && monthIsOver && manual.field}

              {data.coverage === 'none' && !monthIsOver && (
                <p className="faint" style={{ marginTop: '.6rem' }}>
                  {formatMonth(month)} ещё не закончился — свести его можно будет с 1-го числа
                  следующего месяца. Свод, выписанный сейчас, накрыл бы и те дни, которых ещё не было.
                </p>
              )}

              {data.coverage === 'none' && monthIsOver && (
                <form
                  action={closeMonth.bind(null, userId, month, manual.count)}
                  className="row"
                  style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
                >
                  <button className="btn fixed" type="submit" disabled={manual.missing}>
                    Свести {formatMonth(month)}
                  </button>
                  <small className="faint" style={{ flex: '1 1 14rem' }}>
                    {manual.missing
                      ? 'Сначала укажите смены и нажмите «Пересчитать» — сводить вслепую нельзя, оклад за смены не посчитан.'
                      : 'Свод фиксирует ровно те числа, что показаны выше, и закрывает отмеченные авансы и штрафы. Отменить нельзя.'}
                  </small>
                </form>
              )}

              {data.basis === 'split' && (
                <p className="faint" style={{ marginTop: '.6rem' }}>
                  Свести месяц целиком нельзя: его отрезки уже закрыты сводами выше, и новый свод с
                  ними бы пересёкся.
                </p>
              )}

              {openPayout && (
                <form
                  action={payPayout.bind(null, userId, month, openPayout.id)}
                  className="row"
                  style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
                >
                  <label className="fixed" style={{ flex: '0 1 9rem' }}>
                    Выдал на руки, ₽
                    <input name="paid" inputMode="decimal" defaultValue={openPayout.accrued} required />
                  </label>
                  <button className="btn fixed" type="submit">
                    Отметить выплату
                  </button>
                </form>
              )}
            </>
          }
        />
      </div>
    </section>
  );
}

function WeekOrderChecks({ checks, lines }: { checks: PayrollOrderChecks; lines: PayrollMonth['lines'] }) {
  if (!checks.paidPairs.length && !checks.fullDiscounts.length) return null;
  const vehicles = new Map(lines.map((line) => [line.orderId, [line.vehicle, line.plate].filter(Boolean).join(' · ')]));

  return (
    <section aria-labelledby="week-order-checks" style={{ marginTop: '1rem' }}>
      <h3 id="week-order-checks">Проверьте перед выплатой</h3>
      {checks.paidPairs.length > 0 && (
        <>
          <p>У одной машины два оплаченных заказа. Сверьте, что это разные работы.</p>
          <ul>{checks.paidPairs.map(({ first, second }) => (
            <li key={`${first.id}:${second.id}`}>
              {vehicles.get(first.id) ?? vehicles.get(second.id)}:{' '}
              <Link href={`/orders/${first.id}`}>заказ от {formatDate(first.day)}, оплачено {money(first.paid)}</Link>
              {' и '}
              <Link href={`/orders/${second.id}`}>заказ от {formatDate(second.day)}, оплачено {money(second.paid)}</Link>.
            </li>
          ))}</ul>
        </>
      )}
      {checks.fullDiscounts.length > 0 && (
        <>
          <p>Скидка клиенту 100%. Долю за работу оплачивает студия.</p>
          <ul>{checks.fullDiscounts.map((order) => (
            <li key={order.id}>
              <Link href={`/orders/${order.id}`}>{vehicles.get(order.id)} · заказ от {formatDate(order.day)}</Link>:
              {' '}скидка {money(order.discount)}, начислено {money(order.pay)}.
            </li>
          ))}</ul>
        </>
      )}
    </section>
  );
}


export function WeekMoneySection({ userId, week, data }: { userId: string; week: string; data: PayrollMonth }) {
  const openPayout = data.settledPayouts.find((p) => p.status === 'OPEN');
  const monthlySalary = data.salaryUnit === 'PER_PERIOD';
  const manual = manualShiftInput(data, 'week', week);
  const thisWeek = weekOf();
  const weekIsOver = week < thisWeek;

  return (
    <section className="card" style={{ marginBottom: '1rem' }} aria-label="Деньги">
      <div className="card-b">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h2 className="dr-s">Деньги за неделю</h2>
          <Link className="fixed" href={`?month=${week.slice(0, 7)}`}>
            По месяцам
          </Link>
        </div>

        <PayrollMonthView
          period={{
            title: formatWeek(week),
            prevHref: `?week=${shiftWeek(week, -1)}`,
            nextHref: `?week=${shiftWeek(week, 1)}`,
            prevLabel: 'Предыдущая неделя',
            nextLabel: 'Следующая неделя',
            phrase: 'эту неделю',
            settledText: 'Неделя сведена.',
          }}
          data={data}
          advanceForm={
            week === thisWeek ? (
              <form
                action={addAdvance.bind(null, userId, week)}
                className="row"
                style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
              >
                <label className="fixed" style={{ flex: '0 1 9rem' }}>
                  Выдал аванс, ₽
                  <input name="amount" inputMode="decimal" required />
                </label>
                <label style={{ flex: '1 1 12rem' }}>
                  За что / когда
                  <input name="note" maxLength={500} />
                </label>
                <button className="btn fixed" type="submit">
                  Отметить аванс
                </button>
              </form>
            ) : (
              <p className="faint" style={{ marginTop: '.6rem' }}>
                Аванс записывается сегодняшним днём — отметить его можно на текущей неделе.
              </p>
            )
          }
          payoutForms={
            <>
              {data.coverage === 'none' && monthlySalary && (
                <p className="faint" style={{ marginTop: '.6rem' }} data-testid="monthly-salary-no-week">
                  У сотрудника оклад в месяц, поэтому сводить его нужно по месяцу: в каждый недельный свод
                  оклад вошёл бы целиком.
                </p>
              )}

              {data.orderChecks && <WeekOrderChecks checks={data.orderChecks} lines={data.lines} />}

              {data.coverage === 'none' && (weekIsOver || manual.count != null) && manual.field}

              {data.coverage === 'none' && !weekIsOver && (
                <p className="faint" style={{ marginTop: '.6rem' }}>
                  Неделя ещё идёт — свести её можно будет с понедельника.
                </p>
              )}

              {data.coverage === 'none' && weekIsOver && !monthlySalary && (
                <form
                  action={closeWeek.bind(null, userId, week, manual.count)}
                  className="row"
                  style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
                >
                  <button className="btn fixed" type="submit" disabled={manual.missing}>
                    Свести неделю
                  </button>
                  <small className="faint" style={{ flex: '1 1 14rem' }}>
                    {manual.missing
                      ? 'Сначала укажите смены и нажмите «Пересчитать» — оклад за смены не посчитан.'
                      : 'Свод фиксирует ровно те числа, что показаны выше. Отменить нельзя.'}
                  </small>
                </form>
              )}

              {data.basis === 'split' && (
                <p className="faint" style={{ marginTop: '.6rem' }}>
                  Эту неделю уже частично закрывает свод выше (например, месячный), новый с ним бы пересёкся.
                </p>
              )}

              {openPayout && (
                <form
                  action={payPayout.bind(null, userId, week, openPayout.id)}
                  className="row"
                  style={{ gap: '.6rem', alignItems: 'flex-end', marginTop: '.6rem' }}
                >
                  <label className="fixed" style={{ flex: '0 1 9rem' }}>
                    Выдал на руки, ₽
                    <input name="paid" inputMode="decimal" defaultValue={openPayout.accrued} required />
                  </label>
                  <button className="btn fixed" type="submit">
                    Отметить выплату
                  </button>
                </form>
              )}
            </>
          }
        />
      </div>
    </section>
  );
}
