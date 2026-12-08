import Link from 'next/link';
import { getCalendar } from '@/lib/bookings';
import type { CalendarBooking } from '@/lib/booking-types';
import { addDays, formatTime, fromCents, isoToMoscowSlot, money, moscowToday, orderTotal, plural, toCents } from '@/lib/format';
import { canDeliverOrder, nextActionOf, risksOf } from '@/lib/next-action';
import { arrivedWithoutOrder } from '@/lib/arrived-no-order';
import { MAX_LIMIT, OrderRow, STATUS_LABELS, carOf, consentIsActionable, listOrders } from '@/lib/orders';
import { STUCK_DAYS, getDebtors, getStuckOrders, type Debtor, type StuckOrder } from '@/lib/reports';
import { readViewer, type Viewer } from '@/lib/session';
import { signalsFor, signalsFrom, type SignalMap } from '@/lib/signals';
import { Plate } from '@/app/plate';
import { RiskBadge } from '@/app/risk-badge';
import { carName } from '@/lib/vehicle';

export const dynamic = 'force-dynamic'; // a work centre that is one refresh stale is a work centre that misleads

/**
 * THE WORK CENTRE. What has to happen in the studio today, and nothing else.
 *
 * It is deliberately NOT a dashboard. A dashboard answers «как прошёл месяц» — that screen exists,
 * it is `/dashboard`, and it belongs to the owner. This one answers «что делать сейчас», and the
 * difference shows in what is missing: there are no KPI tiles at the top, because a number nobody can
 * act on is furniture on a screen whose entire job is action.
 *
 * EVERY QUEUE IS A REAL QUERY.
 *   · «Согласие устарело» — the act no longer describes the work (computed by the API, per order)
 *   · «Готовы к выдаче»  — status=READY
 *   · «Стоят слишком долго» — /reports/stuck-orders, counted over the whole shop
 *   · «Не рассчитались» — /reports/debtors, counted over the whole shop (READY and DELIVERED both:
 *     a car is done and unpaid the moment the work is closed, not only after it drives away)
 *   · «Приехали без заказа» — the day's ARRIVED bookings that have no order yet. Every queue above is
 *     built FROM ORDERS, so a car whose order could not be opened fell past all of them
 *   · «Ждём сегодня» — the day's confirmed bookings
 *
 * There is no «пропущенные звонки» and no «просроченные задачи». The studio records neither a call
 * nor a task anywhere in this system, and a queue with nothing behind it is not an empty queue — it is
 * an instruction the interface invented. The screen says what it cannot see, at the bottom, once.
 *
 * A SECTION WITH NOTHING IN IT DOES NOT RENDER. That is the design: the shape of this screen is the
 * information. Six boxes, four of them reading «нет данных», is how an operations screen turns into
 * wallpaper — the eye learns the layout never changes and stops reading it. If only one section is
 * here, there is only one thing to do; if none are, the day is clear and the screen says that instead.
 */
export default async function TodayPage() {
  const viewer = await readViewer();
  const isAdmin = viewer?.role === 'OWNER' || viewer?.role === 'ADMIN';
  const today = moscowToday();

  // The reports are OWNER/ADMIN. A master fetching them does not get a hidden section — he gets a 403
  // inside a Server Component, which is a dead page. (That is not hypothetical: it is how the master's
  // order list went down in production.) So his screen is built from the orders he may read, and it
  // degrades to exactly what it should be: his own cars.
  const [open, stuck, debtors, bookings] = await Promise.all([
    // One bulk read of the orders, so every queue below is cut from the same cloth and no two sections
    // can disagree about the same car.
    listOrders({ limit: MAX_LIMIT }),
    isAdmin ? getStuckOrders() : Promise.resolve<StuckOrder[]>([]),
    isAdmin ? getDebtors() : Promise.resolve<Debtor[]>([]),
    // The Moscow day, fetched as a UTC window one day wider on each side — a Moscow morning lives in
    // the previous UTC day — and then cut back to the day the studio is actually standing in.
    getCalendar(addDays(today, -1), 3)
      .then((bs) => bs.filter((b) => b.startsAt && isoToMoscowSlot(b.startsAt).date === today))
      .catch(() => [] as CalendarBooking[]),
  ]);

  /**
   * Сигналы строятся из УЖЕ прочитанных отчётов, а не читают их заново. Иначе `/today` брал бы
   * `/reports/debtors` дважды за рендер — раз для секции «Не рассчитались», раз внутри сигналов — и
   * платёж, пришедший между двумя чтениями, заставил бы страницу спорить сама с собой: в одной
   * секции «получить оплату», на той же машине в другой — ни следа долга. У мастера оба отчёта
   * пусты по построению, поэтому карта выходит пустой сама, без отдельной проверки роли.
   */
  const signals = signalsFrom(debtors, stuck);

  /**
   * EACH CAR APPEARS EXACTLY ONCE, in the most urgent queue that claims it.
   *
   * The first cut of this screen did not do that, and it was instantly obvious why it had to: the
   * seeded Land Cruiser is READY, its consent is stale, and no master is on it — so it stood in three
   * queues at once and the screen showed four rows for two cars. A to-do list that repeats a task
   * three times is not a to-do list; the admin counts rows to judge how bad the morning is, and this
   * one was lying to them by a factor of two.
   *
   * The car's OTHER reasons do not vanish — they are on the row, as risk badges. That is what the
   * badges are for: the section says why the car is in the queue, the badges say what else is wrong
   * with it.
   *
   * The order below IS the studio's priority, and «Согласие устарело» leads for the same reason it
   * outranks the status ladder in `nextActionOf`: it is the only thing on this screen that can stop a
   * car being handed back. A car that is ready AND outgrown belongs under the consent, because the
   * next thing a human must do to it is the paperwork, not the hand-back.
   */
  const claimed = new Set<string>();
  const claim = (rows: OrderRow[]): OrderRow[] => {
    const fresh = rows.filter((o) => !claimed.has(o.id));
    for (const o of fresh) claimed.add(o.id);
    return fresh;
  };

  const stuckIds = new Set(stuck.map((s) => s.orderId));

  const stale = claim(open.filter(consentIsActionable));
  const ready = claim(open.filter((o) => o.status === 'READY'));
  const stuckRows = claim(open.filter((o) => stuckIds.has(o.id)));
  const unassigned = claim(open.filter((o) => !o.master && o.status !== 'DELIVERED'));

  // The bulk read is capped at the API's maximum. In a studio with a handful of open cars it never
  // binds; in one that has outgrown it, the screen says so rather than letting the admin believe the
  // queues are the whole truth. Saying nothing here is the exact bug the orders list was rebuilt to
  // kill — a screen that shows the first hundred of a hundred and ten and looks complete.
  const capped = open.length >= MAX_LIMIT;

  // Waiting for the client: a slot on today's grid that has not turned into a car on a post yet.
  // NO_SHOW and CANCELLED are history, and a REQUEST holds no slot by design — it waits in the
  // calendar's requests panel, not on the grid.
  const waiting = bookings
    .filter((b) => b.status === 'CONFIRMED')
    .sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));

  /**
   * ПРИЕХАЛ, А ЗАКАЗА НЕТ — и до этой очереди такая машина не попадала НИКУДА.
   *
   * Отметка «Прибыл» открывает заказ сама, но не всегда может: у записи не названа машина, или у
   * услуги цена по осмотру. Тогда отметка стоит, работа идёт, а в системе нет ни позиций, ни суммы,
   * ни долга. Все очереди выше строятся ИЗ ЗАКАЗОВ, поэтому машина без заказа проваливалась мимо
   * них всех — а «Ждём сегодня» показывает только `CONFIRMED`, то есть тех, кто ещё не приехал.
   *
   * Дыра эта старше автоматического открытия: заказ и раньше можно было не открыть. Но пока кнопку
   * жали руками, отказ читали глазами; теперь система обычно справляется сама, админ к этому
   * привыкает, и молчание в редком случае отказа — самое опасное, что здесь может произойти.
   */
  /**
   * И машина, у которой заказ ЕСТЬ, но не от этой записи, сюда не попадает. Заказ можно открыть и
   * мимо брони — walk-in'ом на ту же машину, — а `booking.order` знает только про свою связь. Без
   * этой проверки очередь оговорила бы машину, по которой работа как раз оформлена, и отправила бы
   * админа открывать второй заказ.
   *
   * Проверка эта — ЛУЧШЕЕ, ЧТО МЫ ЗНАЕМ, а не полная правда: общий список заказов упирается в потолок
   * (`capped` ниже), и чужой заказ по той же машине может лежать за срезом. Поэтому подпись очереди
   * говорит ровно про то, что известно наверняка, — «у записи не открыт заказ», — а не про машину.
   */
  /**
   * ТОЛЬКО АДМИНУ — потому что следующий шаг здесь его, а не мастера. Заказ из записи открывает
   * `OWNER`/`ADMIN`, и показать мастеру строку «Открыть заказ» значило бы пообещать ему кнопку,
   * которая ответит 403. Календарь мастер читать вправе, так что очередь собралась бы и у него.
   *
   * Пустой список заодно убирает её из общего счёта: у мастера экран не должен считать дело, которого
   * он не может сделать.
   */
  /**
   * ЖИВАЯ работа, а не вся история. Выданный заказ прошлого визита ничего не говорит о сегодняшнем
   * приезде — а `listOrders` отдаёт заказы ВСЕХ статусов, поэтому проверка по ним целиком прятала бы
   * из очереди любого постоянного клиента. У студии с завсегдатаями это оставило бы очередь пустой
   * ровно там, где она нужна.
   */
  const arrivedNoOrder = !isAdmin ? [] : arrivedWithoutOrder(bookings, open);

  /**
   * WHO IS ARRIVING TODAY AND STILL OWES US MONEY.
   *
   * The screen already knew both halves and said nothing: the debt sat in one section, the booking in
   * another, and the admin had to notice the same surname twice. This is the most valuable minute of
   * the studio's day — the debtor is walking in on their own, and the money can be asked for at the
   * counter instead of chased down a phone line a week later.
   *
   * Keyed BY CLIENT ID, never by name. `/reports/debtors` carries the id for exactly this reason: two
   * Ивановых are two people, and matching on a name would flag an innocent one as a debtor to his face.
   * A client may owe on more than one order, so the sums add up.
   */
  const debtByClient = new Map<string, bigint>();
  for (const d of debtors) {
    debtByClient.set(d.clientId, (debtByClient.get(d.clientId) ?? 0n) + toCents(d.remaining));
  }

  /**
   * ЕСТЬ ЛИ ВООБЩЕ ЧТО ДЕЛАТЬ. Это единственный вопрос, на который отвечает число: ноль — и экран
   * говорит, что день чист, вместо шести пустых коробок. Счётом машин оно НЕ является и не
   * притворяется: деньги считаются по заказам, а не по машинам, и у одного автомобиля законно
   * бывает два неоплаченных заказа — старый выданный и сегодняшний готовый.
   *
   * «Не рассчитались» — единственная очередь вне `claim()`, и это намеренно: деньги и работа разные
   * оси. Готовая неоплаченная машина законно стоит и под бумагой (следующее действие — переподписать
   * акт), и здесь (следующее действие — забрать деньги), потому что делают это разные люди и в
   * разные моменты.
   *
   * Из долгов в счёт всё же идут только те, кого рабочие очереди не забрали: машина, уже стоящая
   * под бумагой, не должна поднимать это число ещё раз просто потому, что за неё не заплатили. `waiting` вычитать не из чего — это записи,
   * а не заказы, и общих идентификаторов у них с ними нет.
   */
  const owingOnly = debtors.filter((d) => !claimed.has(d.orderId)).length;
  const queues =
    ready.length +
    stuckRows.length +
    stale.length +
    owingOnly +
    arrivedNoOrder.length +
    waiting.length +
    unassigned.length;

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Сегодня</h1>
          <div className="faint">{longDate(today)}</div>
        </div>
        <div className="right">
          <Link className="btn small" href="/orders">
            Все заказы →
          </Link>
        </div>
      </header>

      {queues === 0 ? (
        <div className="allclear">
          <span aria-hidden style={{ fontSize: '20px' }}>✓</span>
          <div>
            <b>Ничего не ждёт.</b>
            <p>
              Готовых к выдаче нет, долгов нет, ни один заказ не стоит дольше {STUCK_DAYS}{' '}
              {plural(STUCK_DAYS, 'дня', 'дней', 'дней')}. Записей на сегодня тоже нет.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Consent first: it is the only thing on this screen that can legally stop a car being handed
              back, so a car that is both ready AND outgrown belongs here — the next thing a human must
              do to it is the paperwork, not the hand-back. */}
          <Queue
            title="Согласие устарело"
            tone="warn"
            why="подписанный акт больше не описывает работы"
            rows={stale}
            signals={signals}
            viewer={viewer}
          />

          {/* Then the cars standing finished in the yard. A finished car is the most expensive thing in
              a detailing studio: it blocks the post AND the money, and one phone call fixes both. */}
          <Queue
            title="Готовы к выдаче"
            tone="ok"
            why="машина занимает пост, пока её не забрали"
            rows={ready}
            signals={signals}
            viewer={viewer}
          />

          {isAdmin && (
            <Queue
              title="Стоят слишком долго"
              tone="warn"
              why={`открыты дольше ${STUCK_DAYS} ${plural(STUCK_DAYS, 'дня', 'дней', 'дней')} и не выданы`}
              rows={stuckRows}
              signals={signals}
            viewer={viewer}
            />
          )}

          {/* Money owed on work already closed. READY belongs here too: the car is finished and the
              client was told a number, whether or not anyone has driven it off the lot yet — waiting
              for the hand-back to name the debt would hide the READY ones that never leave a queue
              (paid at the counter the moment they are marked delivered). */}
          {isAdmin && debtors.length > 0 && (
            <section className="tsec danger">
              <div className="tsec-h">
                <h2>Не рассчитались</h2>
                <span className="n">{debtors.length}</span>
                <span className="why">работа закрыта, деньги не пришли</span>
              </div>
              <div className="olist">
                {debtors.map((d) => (
                  <div key={d.orderId} className="orow silent">
                    <div className="ocol">
                      {/* Плашка берётся из САМОГО заказа, а не пишется одним словом на всю секцию:
                          готовая машина стоит в цеху, выданная уехала, и звонить про них надо
                          по-разному. */}
                      <span className={`pill st-${d.status.toLowerCase()}`}>{STATUS_LABELS[d.status]}</span>
                    </div>
                    <div className="ocol">
                      <Link href={`/orders?peek=${d.orderId}`} className="oname ostretch" scroll={false}>
                        {d.clientName}
                      </Link>
                    </div>
                    <div className="ocol">
                      <div className="onext">Получить оплату</div>
                      <div className="orisks">
                        <RiskBadge risk={{ label: `Долг ${money(d.remaining)}`, tone: 'danger' }} />
                      </div>
                    </div>
                    <div className="ocol muted omaster">
                      <span className="faint">внесено {money(d.paid)}</span>
                    </div>
                    <div className="ocol ototal tnum">{money(d.total)}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {arrivedNoOrder.length > 0 && (
            <section className="tsec warn">
              <div className="tsec-h">
                <h2>Приехали без заказа</h2>
                <span className="n">{arrivedNoOrder.length}</span>
                <span className="why">у записи не открыт заказ</span>
              </div>
              <div className="olist">
                {arrivedNoOrder.map((b) => (
                  <div key={b.id} className="orow">
                    <div className="ocol">
                      <span className="otime tnum">{b.startsAt ? formatTime(b.startsAt) : '—'}</span>
                    </div>
                    <div className="ocol">
                      {/* Имя ведёт в календарь того дня: карточка записи открывается оттуда, и
                          только она умеет назвать, чего заказу не хватило. */}
                      <Link href={`/calendar?date=${today}&view=posts`} className="oname">
                        {b.client?.name ?? 'Без имени'}
                      </Link>
                      {b.vehicle && (
                        <div className="ocar">
                          <span className="muted">{carName(b.vehicle)}</span>
                          {b.vehicle.plate && <Plate plate={b.vehicle.plate} />}
                        </div>
                      )}
                    </div>
                    <div className="ocol">
                      <div className="onext">Открыть заказ</div>
                      {/* Причину называем ТОЛЬКО когда знаем её наверняка. Отсутствие машины видно
                          отсюда; всё остальное («у услуги не названа цена», «позиций нет») знает
                          открытие заказа, и угадывать за него значило бы отправить админа искать не
                          то. Карточка записи скажет точно. */}
                      {!b.vehicle && (
                        <div className="orisks">
                          <RiskBadge risk={{ label: 'Нет машины', tone: 'warn' }} />
                        </div>
                      )}
                    </div>
                    <div className="ocol muted omaster" />
                    <div className="ocol ototal" />
                  </div>
                ))}
              </div>
            </section>
          )}

          {waiting.length > 0 && (
            <section className="tsec">
              <div className="tsec-h">
                <h2>Ждём сегодня</h2>
                <span className="n">{waiting.length}</span>
                <span className="why">подтверждённые записи</span>
              </div>
              <div className="olist">
                {waiting.map((b) => (
                  <BookingLine
                    key={b.id}
                    booking={b}
                    debt={b.client ? (debtByClient.get(b.client.id) ?? null) : null}
                  />
                ))}
              </div>
            </section>
          )}

          <Queue title="Без мастера" tone={null} why="никто не назначен на работу" rows={unassigned} signals={signals}
            viewer={viewer} />
        </>
      )}

      {/* What this screen cannot see. It is here on purpose and it is not an apology: an operations
          screen that silently omits a whole class of work teaches the admin that it is complete, and
          the first thing it hides is the first thing they stop checking. */}
      <p className="gap">
        Экран показывает только то, что система действительно знает: заказы, акты, оплаты и записи.
        Звонки и задачи она не ведёт — их нет в базе, поэтому их нет и здесь.
        {capped && (
          <>
            {' '}
            Просмотрены последние {MAX_LIMIT} открытых заказов — если студия ведёт больше, остальные
            ищите в «Заказах».
          </>
        )}
      </p>
    </main>
  );
}

/**
 * One queue. It renders NOTHING when it is empty — see the note on the page: the shape of the screen
 * is the information.
 *
 * The count is the number of ROWS, and after the de-duplication above that is exactly what it means:
 * how many cars this queue is asking you to deal with. A car already claimed by a more urgent queue is
 * not counted twice, because you are not going to do it twice.
 */
function Queue({
  title,
  tone,
  why,
  rows,
  signals,
  viewer,
}: {
  title: string;
  tone: 'ok' | 'warn' | 'danger' | null;
  why: string;
  rows: OrderRow[];
  signals: SignalMap;
  viewer: Viewer | null;
}) {
  if (rows.length === 0) return null;

  return (
    <section className={`tsec${tone ? ` ${tone}` : ''}`}>
      <div className="tsec-h">
        <h2>{title}</h2>
        <span className="n">{rows.length}</span>
        <span className="why">{why}</span>
      </div>
      <div className="olist">
        {rows.map((o) => (
          <QueueLine key={o.id} order={o} signals={signals} viewer={viewer} />
        ))}
      </div>
    </section>
  );
}

/** The same five columns as the orders list, so an admin does not learn two tables. */
function QueueLine({ order, signals, viewer }: { order: OrderRow; signals: SignalMap; viewer: Viewer | null }) {
  const s = signalsFor(signals, order.id);
  // Same rule as the list: a move this viewer cannot make is not their next step. Only the primary
  // master may hand a car back.
  const next = nextActionOf(order, s, { canDeliver: canDeliverOrder(order, viewer) });
  const risks = risksOf(order, s);

  return (
    <div className="orow">
      <div className="ocol">
        <span className={`pill st-${order.status.toLowerCase()}`}>{STATUS_LABELS[order.status]}</span>
      </div>

      <div className="ocol">
        {/* Into the drawer, on the orders list — the car opens beside the queue it came from, and the
            admin can work straight down the rest of it. */}
        <Link href={`/orders?peek=${order.id}`} className="oname ostretch" scroll={false}>
          {order.client.name}
        </Link>
        <div className="ocar">
          <span className="muted">{carOf(order)}</span>
          {order.vehicle.plate && (
            <Plate plate={order.vehicle.plate} href={`/orders?vehicleId=${order.vehicle.id}`} />
          )}
        </div>
      </div>

      <div className="ocol">
        {next && <div className="onext">{next}</div>}
        {risks.length > 0 && (
          <div className="orisks">
            {risks.map((r) => (
              <RiskBadge key={r.label} risk={r} />
            ))}
          </div>
        )}
      </div>

      <div className="ocol muted omaster">{order.master?.name ?? <span className="faint">не назначен</span>}</div>

      <div className="ocol ototal tnum">{money(orderTotal(order))}</div>
    </div>
  );
}

/**
 * A car expected today. The TIME is the subject here, so it takes the place the status pill holds.
 *
 * `debt` is the point of this row now: the person walking in at noon may be the one who drove away
 * last week without paying. The studio's best chance to be paid is the counter, not a phone call — and
 * until now the screen held both facts and connected neither, leaving the admin to spot the same
 * surname in two different sections.
 */
function BookingLine({ booking, debt }: { booking: CalendarBooking; debt: bigint | null }) {
  const at = booking.startsAt ? formatTime(booking.startsAt) : '—';
  const owes = debt !== null && debt > 0n;

  return (
    <div className={`orow${owes ? '' : ' silent'}`}>
      {/* The time is NOT a next step, and it must not wear `.onext` — which is what it did until a test
          could not tell the two apart inside one row. A class that means «what to do» has to keep
          meaning that, or it stops being a hook anyone can rely on. */}
      <div className="ocol">
        <span className="otime tnum">{at}</span>
      </div>

      <div className="ocol">
        {/* A debtor's name is a link — straight to their card, where the debt and the unpaid order are.
            Everyone else's is plain text: this row is about a car arriving, not about a person, and a
            page of blue names would spend the attention the one that matters needs. */}
        {owes && booking.client ? (
          <Link href={`/clients?peek=${booking.client.id}`} className="oname" scroll={false}>
            {booking.client.name}
          </Link>
        ) : (
          <span className="oname">{booking.client?.name ?? 'Без имени'}</span>
        )}
        {booking.vehicle && (
          <div className="ocar">
            <span className="muted">
              {carName(booking.vehicle)}
            </span>
            {booking.vehicle.plate && <Plate plate={booking.vehicle.plate} />}
          </div>
        )}
        {/* Просьба клиента, записанная к этому визиту. Мастер утром смотрит сюда, а не в календарь —
            ради этой строки заметка и заводилась. */}
        {booking.comment && <div className="faint">{booking.comment}</div>}
      </div>

      {/* A booking that already became an order has nothing left to ask for; one that has not is the
          admin's next move the moment the car rolls in. The debt rides underneath as the REASON —
          taking the car is still what happens first; asking for the money is what must not be
          forgotten while it does. */}
      <div className="ocol">
        {booking.order ? (
          <Link href={`/orders?peek=${booking.order.id}`} className="onext" scroll={false}>
            Заказ открыт →
          </Link>
        ) : (
          <div className="onext">Принять машину</div>
        )}
        {owes && (
          <div className="orisks">
            <RiskBadge risk={{ label: `Должен ${money(fromCents(debt))}`, tone: 'danger' }} />
          </div>
        )}
      </div>

      <div className="ocol muted omaster">
        {booking.master?.name ?? <span className="faint">не назначен</span>}
        {booking.post && <div className="faint">{booking.post.name}</div>}
      </div>

      <div className="ocol ototal">
        <Link className="btn small" href="/calendar">
          Календарь
        </Link>
      </div>
    </div>
  );
}


/** «понедельник, 14 июля» — the day the person is standing in, spelled out. */
function longDate(date: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${date}T12:00:00Z`));
}
