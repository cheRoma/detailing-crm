'use client';

import { useEffect, useState, useTransition } from 'react';
import { ClientVehicleFields, useClientVehicle } from '@/app/client-vehicle';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { type CalendarBooking } from '@/lib/booking-types';
import { formatMinutes, isoToMoscowSlot, moscowSlotToIso } from '@/lib/format';
import type { ClientRef, MasterRef, ServiceRef } from '@/lib/references';
import { absenceWarning, masterLabel } from '@/lib/master-hints';
import { confirmRequestAction, createBookingAction, moveBookingAction, resizeBookingAction } from './booking-actions';
import { BookingDetail } from './booking-detail';
import { MoveProvider } from './move-context';
import { ResizeProvider } from './resize-context';
import { DAY_WINDOW, SLOTS } from './grid';
import { ServicePicker } from './service-picker';
import { callAction } from '@/lib/call-action';
import type { AdminShift } from '@/lib/admin-shifts';

/** The grid gives us only id + name per post; that is all the sheet's post picker needs. */
export type PostOption = { id: string; name: string };

/** When present, the sheet confirms this incoming request instead of creating a booking from scratch. */
export type ConfirmTarget = {
  id: string;
  client: ClientRef | null;
  vehicleId: string | null;
  name: string;
  phone: string;
  note: string;
  // A bot request carries the slot the client picked; a site request has none — see openConfirm.
  startsAt: string | null;
  serviceIds: string[];
};

interface Slot {
  postId?: string;
  masterId?: string;
  minutes: number;
}

/**
 * Wraps the day grid and turns an empty slot into a booking. A click anywhere on a slot button opens
 * the sheet pre-filled with that post and time; the header button opens it on the first post at
 * opening time. Only admins get this — a master cannot create bookings, so the page renders the grid
 * without this layer for them.
 */
export function BookingLayer({
  posts,
  services,
  masters,
  shift,
  today,
  bookings,
  date,
  slotAttr,
  isAdmin,
  children,
}: {
  posts: PostOption[];
  services: ServiceRef[];
  masters: MasterRef[];
  shift: AdminShift;
  today: string;
  bookings: CalendarBooking[];
  date: string;
  /** Что значит колонка в текущем виде: пост или мастер. Знает это только слой — карточке не нужно. */
  slotAttr: 'post' | 'master';
  isAdmin: boolean;
  children: React.ReactNode;
}) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [, startMove] = useTransition();

  const onGridClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    // A card sits on top of its slot, so check for it first: clicking an existing booking opens its
    // detail sheet; clicking bare slot area opens the new-booking sheet pre-filled with that slot.
    const card = target.closest<HTMLElement>('[data-booking-id]');
    if (card) {
      setDetailId(card.dataset.bookingId!);
      return;
    }
    const el = target.closest<HTMLElement>('[data-start-min]');
    if (!el) return;
    // In the posts view the slot carries data-post-id; in the masters view, data-master-id. Read
    // whichever is present. The «Не назначено» lane's synthetic id maps to «no master».
    setSlot({
      postId: el.dataset.postId,
      masterId: el.dataset.masterId === '__none__' ? undefined : el.dataset.masterId,
      minutes: Number(el.dataset.startMin),
    });
  };

  /**
   * Карточку увели и отпустили. Куда — уже посчитано в ней самой: колонка по попаданию, время по
   * пройденным пикселям. Слою остаётся перевести колонку в то, чем она является в этом виде.
   *
   * Отказ показывается той же плашкой, что и у растягивания: причина («слот занят») должна читаться
   * там же, где тянули, а карточка возвращается на место сама — сетка перерисуется из данных,
   * которых никто не менял.
   */
  const onMoveBooking = (bookingId: string, colId: string, startMin: number) => {
    setMoveError(null);
    // Синтетический id полосы «Не назначено» означает «снять мастера» → null.
    const tgt =
      slotAttr === 'post' ? { postId: colId } : { masterId: colId === '__none__' ? null : colId };
    startMove(async () => {
      const res = await callAction(() => moveBookingAction(bookingId, tgt, moscowSlotToIso(date, startMin)));
      if (res?.error) setMoveError(res.error);
    });
  };

  /**
   * Растянули карточку. Отказ показывается той же плашкой, что и у переноса: причина («слот занят»,
   * «студия закрывается в 22:00») должна читаться там же, где тянули, а карточка возвращается к
   * прежней высоте сама — сетка перерисуется из данных, которых никто не менял.
   */
  const onResize = (bookingId: string, endMin: number, seenStartsAt: string, seenEndsAt: string) => {
    setMoveError(null);
    startMove(async () => {
      const res = await callAction(() => resizeBookingAction(bookingId, moscowSlotToIso(date, endMin), seenStartsAt, seenEndsAt));
      if (res?.error) setMoveError(res.error);
    });
  };

  const detail = detailId ? bookings.find((b) => b.id === detailId) ?? null : null;

  return (
    <>
      {/* Always shown for admins — a post is optional, so a posts-less studio can still create a
          booking (hung on a master or nothing). The «Заявки» inbox lives in the page header
          (RequestsButton) so it is reachable from every calendar view, not only this day grid. */}
      <div className="row" style={{ marginBottom: '.6rem' }}>
        {/* No default post: since posts are typed (WASH/DETAILING) and the grid sorts wash-first,
            defaulting to posts[0] would preselect a wash post and make every detailing booking fail
            with a wrong-type 400 until the admin changed it. Open on «— без поста —» and let the admin
            pick; the pool places it by type. Clicking a specific post column still pre-fills that post. */}
        <button
          type="button"
          className="btn primary fixed"
          onClick={() => setSlot({ minutes: DAY_WINDOW.openMin })}
        >
          ＋ Новая запись
        </button>
      </div>
      {moveError && (
        <div className="banner err" role="alert" style={{ marginTop: 0 }}>
          <span aria-hidden>✕</span>
          <span>{moveError}</span>
        </div>
      )}
      <div onClick={onGridClick}>
        <MoveProvider value={onMoveBooking}>
          <ResizeProvider value={onResize}>{children}</ResizeProvider>
        </MoveProvider>
      </div>

      {slot && (
        <Sheet
          key={`${slot.postId ?? ''}-${slot.masterId ?? ''}-${slot.minutes}`}
          posts={posts}
          services={services}
          masters={masters}
          date={date}
          slot={slot}
          onClose={() => setSlot(null)}
        />
      )}
      {detail && <BookingDetail key={detail.id} booking={detail} services={services} shift={shift} today={today}
        isAdmin={isAdmin} onClose={() => setDetailId(null)} />}
    </>
  );
}

export function Sheet({
  posts,
  services,
  masters,
  date,
  slot,
  request,
  onClose,
}: {
  posts: PostOption[];
  services: ServiceRef[];
  masters: MasterRef[];
  date: string;
  slot: Slot;
  request?: ConfirmTarget;
  onClose: () => void;
}) {
  // A request with a saved client opens that card. Only an unlinked request starts a draft from the note.
  // `allowNoVehicle`: запись живёт без машины до самого заказа, поэтому этой форме разрешено
  // сказать «пока неизвестна». Модалке walk-in заказа — нет: там машина уже в цеху.
  const cv = useClientVehicle({
    initialClient: request?.client,
    initialVehicleId: request?.vehicleId,
    prefill: request && !request.client ? { name: request.name, phone: request.phone } : undefined,
    allowNoVehicle: true,
  });

  // A bot-filed request carries the real slot the client picked; a site request (or a fresh booking)
  // has none, so the form falls back to the clicked/default slot exactly as before.
  const requestSlot = request?.startsAt ? isoToMoscowSlot(request.startsAt) : null;

  const [serviceIds, setServiceIds] = useState<string[]>(request?.serviceIds ?? []);
  // Raw text per open-price service id (`Service.openPrice`) — empty/absent stays «цена по осмотру».
  // A request never carries prior amounts (it is unconfirmed, never priced), so this always starts
  // empty; nothing here pre-fills from an existing booking because the sheet has no edit-booking mode.
  const [openPriceInputs, setOpenPriceInputs] = useState<Record<string, string>>({});
  const [postId, setPostId] = useState(slot.postId ?? '');
  const [masterId, setMasterId] = useState(slot.masterId ?? '');
  const [bookDate, setBookDate] = useState(requestSlot?.date ?? date);
  const [minutes, setMinutes] = useState(requestSlot?.minutes ?? slot.minutes);

  const [error, setError] = useState<string | null>(null);
  /**
   * Мастера С ПОДСКАЗКАМИ для выбранных даты и услуги.
   *
   * Перезапрашиваются при их изменении, а не считаются один раз на сервере: дату и услугу меняют
   * прямо здесь, и посчитанная заранее подсказка через секунду говорила бы про другой день. Пока
   * ответ не пришёл — показываем то, что дала страница, без ярлыков: список не должен мигать.
   */
  /**
   * Ответ хранится ВМЕСТЕ с запросом, на который он получен, и используется только если запрос
   * совпадает с текущим. Так подсказки не переживают смену даты или услуги: пока летит новый ответ
   * (или если он не долетит вовсе), список показывается без ярлыков. Уверенно сказанная вчерашняя
   * правда хуже молчания.
   *
   * Ключ, а не сброс состояния в эффекте: setState в теле эффекта каскадит рендеры, и линтер
   * справедливо на это ругается.
   */
  const [hinted, setHinted] = useState<{ key: string; list: MasterRef[] } | null>(null);

  const hintService = serviceIds[0];
  const hintKey = `${hintService ?? ''}|${bookDate}`;
  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams();
    if (hintService) q.set('serviceId', hintService);
    if (bookDate) q.set('on', bookDate);
    fetch(`/api/masters?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MasterRef[] | null) => {
        // Подсказки — украшение выбора, а не его условие: не ответило, значит просто без ярлыков.
        if (!cancelled && data) setHinted({ key: `${hintService ?? ''}|${bookDate}`, list: data });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hintService, bookDate]);

  const pickList = hinted?.key === hintKey ? hinted.list : masters;
  const chosenMaster = pickList.find((m) => m.id === masterId);
  const [pending, startTransition] = useTransition();

  const activeServices = services.filter((s) => s.active);
  const chosen = activeServices.filter((s) => serviceIds.includes(s.id));
  const totalMin = chosen.reduce((sum, s) => sum + s.durationMin, 0);
  const endMinutes = minutes + totalMin;

  // A post is optional: a booking can hang on a master (or on nothing) and the API places it by
  // branch/lock/conflict without one.
  const canSubmit = cv.ready && serviceIds.length > 0 && !pending;

  const toggleService = (id: string) =>
    setServiceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const setOpenPriceAmount = (serviceId: string, value: string) =>
    setOpenPriceInputs((prev) => ({ ...prev, [serviceId]: value }));

  const submit = () => {
    setError(null);
    /**
     * Отсутствие — повод ПЕРЕСПРОСИТЬ, а не запретить.
     *
     * Сознательно строже, чем с навыками: пустая галочка умения означает, что неполны НАШИ ДАННЫЕ,
     * а отпуск — что неполна РЕАЛЬНОСТЬ, человека физически нет. Первое не повод мешать работать,
     * второе — повод убедиться. Но и не запрет: мастер выходит на день подменить, отпуск отмечают
     * задним числом, а брони уже стоят.
     */
    const warning = absenceWarning(chosenMaster);
    if (warning && !window.confirm(warning)) return;
    const distinctServiceIds = [...new Set(serviceIds)];
    // Only the ones the admin actually typed a number for — a blank box is not «0», it stays «цена по
    // осмотру» all the way to the receipt. Guard against a stray non-numeric value the same way.
    const openPrices = distinctServiceIds
      .map((serviceId) => ({ serviceId, raw: openPriceInputs[serviceId]?.trim() ?? '' }))
      .filter(({ raw }) => raw !== '' && Number.isFinite(Number(raw)))
      .map(({ serviceId, raw }) => ({ serviceId, price: Number(raw) }));
    const payload = {
      ...cv.toInput(),
      startsAt: moscowSlotToIso(bookDate, minutes),
      // Duplicates would make the API reject the set (its length check), and duration is per distinct
      // service anyway — send each once.
      serviceIds: distinctServiceIds,
      // Post is optional; don't send an empty string when «— без поста —» is chosen.
      ...(postId ? { postId } : {}),
      ...(masterId ? { masterId } : {}),
      ...(openPrices.length > 0 ? { openPrices } : {}),
    };
    startTransition(async () => {
      const res = request ? await callAction(() => confirmRequestAction(request.id, payload)) : await callAction(() => createBookingAction(payload));
      if (res?.error) setError(res.error);
      else onClose(); // revalidatePath already refreshed the grid
    });
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{request ? 'Подтвердить заявку' : 'Новая запись'}</h2>
          <button className="btn small" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {request && <pre className="reqnote">{request.note}</pre>}
          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <ClientVehicleFields cv={cv} idPrefix="bk" />

          {/* Services */}
          <h3 className="sheet-s">Услуги</h3>
          <ServicePicker
            services={activeServices}
            selectedIds={serviceIds}
            onToggle={toggleService}
            openPriceAmounts={openPriceInputs}
            onOpenPriceChange={setOpenPriceAmount}
          />

          {/* Slot: post, master, date, time */}
          <h3 className="sheet-s">Слот</h3>
          <div className="row">
            <div>
              <label htmlFor="bk-post">Пост</label>
              <select id="bk-post" value={postId} onChange={(e) => setPostId(e.target.value)}>
                <option value="">— без поста —</option>
                {posts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bk-master">Мастер</label>
              <select id="bk-master" value={masterId} onChange={(e) => setMasterId(e.target.value)}>
                <option value="">— не назначать —</option>
                {pickList.map((m) => (
                  <option key={m.id} value={m.id}>
                    {masterLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="row" style={{ marginTop: '.6rem' }}>
            <div>
              <label htmlFor="bk-date">Дата</label>
              <input id="bk-date" type="date" value={bookDate} onChange={(e) => setBookDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="bk-time">Время</label>
              <select id="bk-time" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {SLOTS.map((m) => (
                  <option key={m} value={m}>
                    {formatMinutes(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="sheet-f">
          <div className="tnum">
            {totalMin > 0 ? (
              <>
                {formatMinutes(minutes)} → {formatMinutes(endMinutes)} <span className="faint">· {totalMin} мин</span>
              </>
            ) : (
              <span className="faint">Выберите услуги</span>
            )}
          </div>
          <button className="btn primary fixed" type="button" disabled={!canSubmit} onClick={submit}>
            {pending ? 'Сохраняем…' : request ? 'Подтвердить' : 'Записать'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
