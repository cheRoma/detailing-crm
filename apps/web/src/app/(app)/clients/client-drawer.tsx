import Link from 'next/link';
import { cookies } from 'next/headers';
import { ApiError } from '@/lib/api';
import { CLIENT_TYPE_LABELS, getClientDetail, getClientLoyalty, getClientOverview, type ClientOverview } from '@/lib/clients';
import { formatShortMoment, fromCents, money, moscowToday, orderTotal, plural, toCents } from '@/lib/format';
import { LoyaltyPanel } from './loyalty-panel';
import { MAX_LIMIT, STATUS_LABELS, carOf, getOrdersSummary, listOrders, type OrderRow } from '@/lib/orders';
import { getDebtors, type Debtor } from '@/lib/reports';
import { DrawerKeys } from '../orders/drawer-keys';
import { Plate } from '@/app/plate';
import { RiskBadge } from '@/app/risk-badge';
import { updateClientBasics, updateClientRequisites } from './actions';
import { DRAFT_COOKIE, parseDraft } from './draft';
import { carName } from '@/lib/vehicle';

/**
 * One client, beside the list.
 *
 * EVERYTHING IN HERE IS COMPUTED FROM ORDERS THAT EXIST. «Заказов», «Оформлено», «У нас с», «Долг» are
 * read off real rows — the same rows the orders list draws, priced by the same function. That is the
 * entire difference between this panel and the client card a CRM mockup would draw: there is no «LTV»,
 * no «сегмент», no «вероятность оттока» and no «последний контакт», because the studio records no
 * contact anywhere and a score with nothing under it is a number the interface made up and then
 * presented as the studio's own judgement.
 *
 * «ДОЛГ» is the newest of them and it fixes a real blind spot. The panel used to say «Оформлено
 * 10 500 ₽» and stop — true, and useless: 5 500 of it had never been paid, the car was long gone, and
 * nothing on the client's own screen said so. The debt lived on /today and inside the order, so the
 * one person who could not see it was the admin looking the client up — which is the exact moment they
 * might have collected it.
 *
 * `noShowCount` is the API's, and it is derived rather than stored — so correcting a NO_SHOW marked in
 * error corrects the count for free. It is an indicator, not a gate: what to DO about a client who
 * does not turn up is the studio's call, and the deposit rules that would enforce it are parked.
 */
/**
 * Значение поля на рендере отказа.
 *
 * Когда черновик есть, он ГЛАВНЕЕ сохранённого — даже если в нём `null`. Пустое здесь означает
 * «это поле принесли в жертву, чтобы черновик влез в куку» (см. `shrinkToFit`), и подставлять на его
 * место сохранённый текст нельзя: экран показал бы старую заметку как только что набранную, а
 * следующее сохранение отправило бы её обратно — человек «подтвердил» бы то, чего не писал.
 */
function fieldValue(draft: Record<string, string | null> | null, key: string, saved: string | null): string {
  if (draft) return draft[key] ?? '';
  return saved ?? '';
}

export async function ClientDrawer({
  clientId,
  owner,
  closeHref,
  error,
  query,
}: {
  clientId: string;
  owner: boolean;
  closeHref: string;
  /** Текущий поиск по списку — едет в обе формы скрытым полем, чтобы сохранение его не стирало. */
  query?: string;
  /** The server's own sentence from a failed `updateClientRequisites` — `?error=` on the SAME `?peek=`
      URL, the identical shape `invoices/[id]/page.tsx` reads for its card. */
  error?: string;
}) {
  let client;
  let orders: OrderRow[];
  let summary;
  /**
   * WHAT THEY STILL OWE. Counted by the API over the WHOLE shop, then narrowed to this person by
   * `clientId` — which is why the debt is exact even when the history below is capped. Summing it from
   * the hundred rows we happened to fetch would have made it the one number on this panel that
   * silently shrinks as a client gets busier, and it is the number the studio most needs to trust.
   *
   * `null` means WE DO NOT KNOW — the report did not answer. That is a third state, and it exists on
   * purpose. Swallowing the failure and rendering the panel without a debt row would show a debtor as
   * a client who owes nothing: a quiet lie about money, in the voice of a fact, which is the exact
   * class of bug this codebase has a law about. So the failure is carried, not hidden, and the panel
   * says «не удалось получить» where the number should have been.
   */
  let debtors: Debtor[] | null;
  /** Продано / оплачено / баланс по ВСЕМ заказам — те же цифры, что сбоку от записи в календаре. */
  let overview: ClientOverview | null;
  try {
    [client, orders, summary, debtors, overview] = await Promise.all([
      getClientDetail(clientId),
      // Their history, newest first, capped at the API's maximum.
      listOrders({ clientId, limit: MAX_LIMIT }),
      // ...and the AUTHORITATIVE count, from an endpoint that counts every order this person has ever
      // had. The two are not the same question, and conflating them is how this panel would lie: a
      // fleet company with a hundred and ten orders would have been told it had a hundred, and told it
      // in the confident voice of a total.
      getOrdersSummary({ clientId }),
      // A failing report must not take the whole client down with it — the garage, the history and the
      // phone number are all still true and still useful. It must not be silent either. Hence: null.
      getDebtors().catch(() => null),
      // Same rule as the debt: a failed read is «не удалось получить», never a silent zero.
      getClientOverview(clientId).catch(() => null),
    ]);
  } catch (e) {
    if (e instanceof ApiError) return <Missing closeHref={closeHref} status={e.status} />;
    throw e;
  }

  /**
   * REVIEW FIX — the draft `updateClientRequisites` stashes on a refusal (see `actions.ts`'s long
   * comment on `DRAFT_COOKIE`). Trusted ONLY when its own `clientId` matches THIS drawer's: the same
   * cookie would otherwise bleed company A's refused values onto company B's empty ones the moment an
   * admin closed A and peeked at B within the TTL.
   *
   * SECOND REVIEW FIX — gated on `error` too, not just `clientId`. `updateClientRequisites`'s
   * `delete()` used to target the wrong `path` and never actually cleared the stash on a successful
   * save (see that file's comment); reading it whenever the id merely matched meant: refuse on company
   * A → leave the drawer with a CLEAN url (no `?error=`) → come back later → the section still showed
   * A's REFUSED values with no error banner in sight, while what was actually saved sat unseen on
   * `client`. Славик reads a name and an ИНН with no warning attached and believes them — the exact
   * shape of the «оплачено 0 ₽» class of bug, on a different screen. The `delete()` bug is fixed too,
   * but THIS gate is what actually closes it: a stash can only ever surface on the EXACT render that is
   * already showing the refusal it belongs to. No `error` on the URL ⇒ this is not that render ⇒
   * `client`'s own last-SAVED columns, full stop, regardless of what the cookie still says.
   */
  /**
   * THIRD GATE, added with the client's own edit form — `form`. The drawer now carries TWO forms, and
   * the stash belongs to exactly one of them: without this check a refused phone would repaint the
   * requisites section beside it with `undefined`s, which is the same class of lie the `clientId` and
   * `error` gates above already close, entered from a third side.
   */
  let basicsDraft: Record<string, string | null> | null = null;
  let requisitesDraft: Record<string, string | null> | null = null;
  if (error) {
    // Одна форма за раз: рисуем черновик ТОЛЬКО той, о которой говорит баннер. В куке может лежать
    // и второй — от отказа, случившегося раньше, — но показать значения без объясняющей их ошибки
    // значит завести того самого «призрака», ради которого писались две проверки выше.
    const draft = parseDraft((await cookies()).get(DRAFT_COOKIE)?.value, client.id);
    if (draft) {
      const values = draft.forms[draft.activeForm]?.values ?? null;
      if (draft.activeForm === 'basics') basicsDraft = values;
      else requisitesDraft = values;
    }
  }
  // By identity, never by name: two Ивановых are two people, and matching on `clientName` would hand
  // one of them the other's debt.
  const owed = debtors?.filter((d) => d.clientId === clientId) ?? [];
  const debt = owed.reduce((sum, d) => sum + toCents(d.remaining), 0n);
  /** Which of their orders is the unpaid one — so the panel says WHICH, not merely «есть долг». */
  const debtByOrder = new Map(owed.map((d) => [d.orderId, d.remaining]));

  /**
   * DID WE SEE ALL OF IT? Everything below depends on the answer.
   *
   * Money the client has been billed is summed from the rows we fetched — there is no aggregate
   * endpoint for it — and those rows stop at 100. In a detailing studio no private client will ever
   * reach that; a fleet company will. So the panel checks the true count against what it actually
   * read, and when they disagree it stops calling the figure a lifetime total and says what it really
   * is: the last hundred orders. The same goes for «У нас с» — the oldest row we fetched is NOT when
   * this person became a client, it is merely the oldest one we looked at, so a capped panel does not
   * claim to know.
   *
   * This is the law this codebase already paid for once: a number restored from a partial read is a
   * lie, and the dangerous ones are the lies that arrive in the voice of a fact.
   */
  const partial = summary.total > orders.length;

  // Delivered only: an open order is not yet a fact about a person, it is work in progress, and
  // counting it would flatter every regular by whatever is currently on the post.
  const delivered = orders.filter((o) => o.status === 'DELIVERED');
  const spent = delivered.reduce((sum, o) => sum + toCents(orderTotal(o)), 0n);
  const first = partial ? undefined : orders.at(-1);
  const loyalty = client.type === 'INDIVIDUAL' ? await getClientLoyalty(clientId).catch(() => null) : null;

  return (
    <aside className="drawer" role="complementary" aria-label={`Клиент — ${client.name}`}>
      <DrawerKeys closeHref={closeHref} />

      <div className="dr-h">
        <div className="dr-t">
          <h2>{client.name}</h2>
          {client.phone && (
            <a href={`tel:${client.phone}`} className="tnum" style={{ fontSize: '13.5px' }}>
              {client.phone}
            </a>
          )}
        </div>
        <Link href={closeHref} className="btn small x" scroll={false} aria-label="Закрыть панель">
          ✕
        </Link>
      </div>

      <div className="dr-b">
        {/*
          The refusal banner lives HERE, above both forms, and not inside «Реквизиты» where it used to
          sit. That section only renders for a COMPANY, so a private client whose phone was refused
          would have been redirected back to a drawer that said nothing at all — the save simply would
          not have happened, silently, which is worse than an error.
        */}
        {error && (
          <div className="banner err" role="alert" style={{ marginBottom: '.6rem' }}>
            <span aria-hidden>✕</span>
            <span>{error}</span>
          </div>
        )}

        <section>
          <h3 className="dr-s">Сведения</h3>
          <dl className="props">
            {/* The API's count, over everything — not the length of what this panel managed to read. */}
            <dt>Заказов</dt>
            <dd className="num">
              {summary.total === 0 ? <span className="faint">ни одного</span> : summary.total}
            </dd>

            {delivered.length > 0 && (
              <>
                <dt>{partial ? `Оформлено за ${orders.length} последних` : 'Оформлено'}</dt>
                <dd className="num strong">{money(fromCents(spent))}</dd>
              </>
            )}

            {/*
              WHAT THEY STILL OWE — and it is the whole reason this row exists.

              The panel said «Оформлено 10 500 ₽» and stopped, which is true and useless: 5 500 of it
              had never been paid, the car was long gone, and nothing on the client's own screen said
              so. The debt lived on /today and inside the order, so an admin looking the person up —
              the exact moment they might collect it — was the one person who could not see it.

              Silent when there is none. A “Долг 0 ₽” row on every card is a non-fact repeated down the
              whole client base, and it is how a column stops being read.
            */}
            {debtors === null ? (
              <>
                <dt>Долг</dt>
                <dd className="faint">не удалось получить</dd>
              </>
            ) : (
              debt > 0n && (
                <>
                  <dt>Долг</dt>
                  <dd>
                    <RiskBadge risk={{ label: money(fromCents(debt)), tone: 'danger' }} />
                  </dd>
                </>
              )
            )}

            {/*
              БАЛАНС — НЕ ДОЛГ. Долг выше — только готовые и выданные заказы, по нему звонят. Баланс —
              все заказы в любом статусе, как в YClients, с которым студия сверяется (просьба 17.11):
              у клиента с сорока «новыми» неоплаченными заказами долг был 3 900 ₽, а баланс — минус
              почти двести тысяч.
            */}
            {overview === null ? (
              <>
                <dt>Баланс</dt>
                <dd className="faint">не удалось получить</dd>
              </>
            ) : (
              overview.visits > 0 && (
                <>
                  <dt>Продано</dt>
                  <dd className="num">{money(overview.sold)}</dd>
                   <dt>{overview.bonusRedeemed ? 'Оплачено деньгами' : 'Оплачено'}</dt>
                   <dd className="num">{money(overview.paid)}</dd>
                   {overview.bonusRedeemed && <><dt>Списано бонусами</dt><dd className="num">{money(overview.bonusRedeemed)}</dd></>}
                  <dt>Баланс</dt>
                   <dd className="num strong" title="Деньги и списанные бонусы минус продано по всем заказам, в том числе не выданным">
                    {overview.balance.startsWith('-') ? (
                      <span className="danger-text" style={{ fontSize: 'inherit' }}>
                        {money(overview.balance).replace(/^-/, '−')}
                      </span>
                    ) : (
                      money(overview.balance)
                    )}
                  </dd>
                </>
              )
            )}

            {first && (
              <>
                <dt>У нас с</dt>
                <dd className="num">{formatShortMoment(first.createdAt)}</dd>
              </>
            )}

            {/* Only when it happened. A «0 неявок» row on every card is a non-fact repeated down the
                whole client base — the same discipline that stopped the orders list printing «Акта
                нет» on every order that never had one. */}
            {client.noShowCount > 0 && (
              <>
                <dt>Неявки</dt>
                <dd>
                  <span className="risk warn">
                    {client.noShowCount} {plural(client.noShowCount, 'раз', 'раза', 'раз')}
                  </span>
                </dd>
              </>
            )}
          </dl>

          {/*
            The client's own fields, editable — the complaint this form answers was «завести нового
            могу, отредактировать имеющегося не могу». `PATCH /clients/:id` accepted all of this from
            the start; there was simply no form, and the only one on this screen edited company
            requisites.

            It sits BELOW the `<dl>` rather than replacing it because the two say different kinds of
            thing: the list above is computed from orders that exist and cannot be typed into, this is
            what the studio knows and may correct. «Тип» moved down here from the list for the same
            reason — it was the one row up there that was never derived from anything.

            `source` is deliberately absent. It records where the record came from (`yclients` for the
            1138 imported ones); handing it to a form is handing someone an eraser for the provenance.
          */}
          <form
            action={updateClientBasics.bind(null, client.id)}
            style={{ display: 'flex', flexDirection: 'column', gap: '.6rem', marginTop: '.8rem' }}
          >
            <input type="hidden" name="returnQ" value={query ?? ''} />
            <input type="hidden" name="fromError" value={error ? '1' : ''} />
            <label>
              Имя
              <input
                name="name"
                defaultValue={fieldValue(basicsDraft, 'name', client.name)}
                maxLength={200}
                required
              />
            </label>
            <label>
              Телефон
              {/*
                СОХРАНЁННЫЙ номер, а не то, что сейчас в поле: по нему экшен понимает, трогали телефон
                или нет, и не отправляет нетронутый (см. `updateClientBasics`). Именно `client.phone`,
                а не черновик — черновик это то, что человек напечатал и что отвергли.
              */}
              <input type="hidden" name="phoneWas" value={client.phone ?? ''} />
              <input
                name="phone"
                defaultValue={fieldValue(basicsDraft, 'phone', client.phone)}
                inputMode="tel"
                placeholder="+79991234567"
              />
              <small className="faint">
                Пусто — если номера нет. Так же чинится старый номер, который система не принимает.
              </small>
            </label>
            <label>
              Тип
              <select name="type" defaultValue={fieldValue(basicsDraft, 'type', client.type) || client.type}>
                <option value="INDIVIDUAL">{CLIENT_TYPE_LABELS.INDIVIDUAL}</option>
                <option value="COMPANY">{CLIENT_TYPE_LABELS.COMPANY}</option>
              </select>
            </label>
            <label>
              Контактное лицо
              <input
                name="contactPerson"
                defaultValue={fieldValue(basicsDraft, 'contactPerson', client.contactPerson)}
                maxLength={200}
              />
            </label>
            <label>
              Заметка
              <input type="hidden" name="notesWas" value={client.notes ?? ''} />
              {/*
                500, а не «сколько угодно»: отвергнутая форма возвращает набранное через куку, а у
                браузера на неё ~4096 символов имени и значения — считая ПОСЛЕ кодирования, где
                кириллица весит по три символа на байт. Заметка на 500 знаков даёт 3590 и проходит,
                на 2000 — почти 12 000, и кука не ставится ВООБЩЕ: теряется весь ввод, а не только
                хвост заметки. Обещание «ничего не пропадёт» дороже длинного поля.
              */}
              <textarea
                name="notes"
                defaultValue={fieldValue(basicsDraft && 'notes' in basicsDraft ? basicsDraft : null, 'notes', client.notes)}
                rows={3}
                maxLength={500}
              />
              <small className="faint">Что важно помнить про этого клиента. До 500 знаков.</small>
            </label>
            {/*
              Подпись называет, ЧТО сохраняется, а не просто «Сохранить». В этой панели теперь две
              формы, и две одинаковые кнопки рядом — это вопрос «какую из них я сейчас нажал»,
              который человек задаёт уже ПОСЛЕ нажатия.
            */}
            <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
              Сохранить сведения
            </button>
          </form>
        </section>

        {/*
          Only a COMPANY has legal requisites to bill — an INDIVIDUAL client has no `companyInn` column
          worth showing a form for, and a section that renders four always-blank, always-disabled fields
          on every private client would be exactly the non-fact this codebase's own law (see `dr-s`
          «Долг»/«Неявки» above) keeps this drawer free of. `client.type` is the API's own discriminator,
          read here rather than inferred from whether the four fields happen to be filled.
        */}
        {client.type === 'INDIVIDUAL' && (loyalty
          ? <LoyaltyPanel key={clientId} data={loyalty} clientId={clientId} owner={owner} today={moscowToday()} />
          : <p className="faint" role="status">Не удалось загрузить бонусы и скидку клиента.</p>)}
        {client.type === 'COMPANY' && (
          <section>
            <h3 className="dr-s">Реквизиты</h3>
            {/*
              One `PATCH /clients/:id` on submit, never per-field — see `actions.ts`'s own comment.
              Four fields, no bank of its own: a buyer is billed, never paid from.
            */}
            <form
              action={updateClientRequisites.bind(null, client.id)}
              style={{ display: 'flex', flexDirection: 'column', gap: '.6rem' }}
            >
              <input type="hidden" name="returnQ" value={query ?? ''} />
              <input type="hidden" name="fromError" value={error ? '1' : ''} />
              <label>
                Юридическое название
                <input name="companyLegalName" defaultValue={fieldValue(requisitesDraft, 'companyLegalName', client.companyLegalName ?? null)} maxLength={300} />
              </label>
              <div className="row">
                <label className="fixed" style={{ flex: '1 1 7rem' }}>
                  ИНН
                  <input
                    name="companyInn"
                    defaultValue={fieldValue(requisitesDraft, 'companyInn', client.companyInn ?? null)}
                    maxLength={12}
                    inputMode="numeric"
                  />
                </label>
                <label className="fixed" style={{ flex: '1 1 6rem' }}>
                  КПП
                  <input
                    name="companyKpp"
                    defaultValue={fieldValue(requisitesDraft, 'companyKpp', client.companyKpp ?? null)}
                    maxLength={9}
                    inputMode="numeric"
                  />
                </label>
              </div>
              <label>
                Юридический адрес
                <input
                  name="companyLegalAddress"
                  defaultValue={fieldValue(requisitesDraft, 'companyLegalAddress', client.companyLegalAddress ?? null)}
                  maxLength={500}
                />
              </label>
              <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
                Сохранить реквизиты
              </button>
            </form>
          </section>
        )}

        <section>
          <h3 className="dr-s">Гараж</h3>
          {client.vehicles.length === 0 ? (
            <p className="faint" style={{ margin: 0 }}>
              Машин пока нет.
            </p>
          ) : (
            <div className="chips">
              {client.vehicles.map((v) => (
                <Link key={v.id} href={`/orders?vehicleId=${v.id}`} className="chipr" scroll={false}>
                  <span className="k">Авто</span>
                  <span>
                    {carName(v)}
                  </span>
                  {v.plate && <Plate plate={v.plate} />}
                </Link>
              ))}
            </div>
          )}
        </section>

        <section>
          <h3 className="dr-s">История заказов</h3>
          {partial && (
            <p className="faint" style={{ margin: '0 0 .5rem' }}>
              Показаны {orders.length} последних из {summary.total}.
            </p>
          )}
          {orders.length === 0 ? (
            <p className="faint" style={{ margin: 0 }}>
              Заказов ещё не было.
            </p>
          ) : (
            <ul className="tl">
              {orders.map((o) => {
                // WHICH order is the unpaid one. «У клиента долг» sends the admin hunting through a
                // history; «этот заказ не оплачен» is a place to click. The badge rides the row, and the
                // row is already a link to it.
                const owes = debtByOrder.get(o.id);
                return (
                  <li key={o.id} className={o.status === 'DELIVERED' ? 'mark' : undefined}>
                    <b>
                      <Link href={`/orders?peek=${o.id}`} scroll={false}>
                        {carOf(o)} — {money(orderTotal(o))}
                      </Link>
                    </b>
                    <time dateTime={o.createdAt}>{formatShortMoment(o.createdAt)}</time>
                    <div className="det">
                      {STATUS_LABELS[o.status]}
                      {owes && (
                        <>
                          {' '}
                          <RiskBadge risk={{ label: `Долг ${money(owes)}`, tone: 'danger' }} />
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/*
        THE INK BUTTON IS THE NEXT STEP — the same law the order screens obey.

        For a client who owes, the next step is not «позвонить», it is «получить оплату», and the form
        that takes it lives on the order. So the ink goes there, and the phone drops to a plain button.
        A single unpaid order links straight to it; several link to the person's orders, because the
        panel must not guess which one the admin means.
      */}
      <div className="dr-f">
        {debt > 0n ? (
          <Link
            className="btn primary"
            href={owed.length === 1 ? `/orders/${owed[0].orderId}` : `/orders?clientId=${client.id}`}
          >
            Получить оплату
          </Link>
        ) : null}

        {client.phone && (
          <a href={`tel:${client.phone}`} className={debt > 0n ? 'btn' : 'btn primary'}>
            Позвонить
          </a>
        )}

        <Link className="btn" href={`/orders?clientId=${client.id}`}>
          Все заказы →
        </Link>
      </div>
    </aside>
  );
}

/**
 * The client behind the link cannot be shown — and the panel says WHICH of the two reasons it is.
 * «Такого клиента больше нет» printed over a network hiccup is a small lie that sends an admin looking
 * for a person they never lost.
 */
function Missing({ closeHref, status }: { closeHref: string; status: number }) {
  return (
    <aside className="drawer" role="complementary" aria-label="Клиент недоступен">
      <DrawerKeys closeHref={closeHref} />
      <div className="dr-h">
        <div className="dr-t">
          <h2>Клиент недоступен</h2>
        </div>
        <Link href={closeHref} className="btn small x" scroll={false} aria-label="Закрыть панель">
          ✕
        </Link>
      </div>
      <div className="dr-b">
        <p className="muted" style={{ margin: 0 }}>
          {status === 404 ? 'Такого клиента больше нет.' : 'Не удалось загрузить карточку — попробуйте ещё раз.'}
        </p>
      </div>
    </aside>
  );
}
