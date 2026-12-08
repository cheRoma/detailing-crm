'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { useRef, useState, useTransition } from 'react';
import { BOOKING_STATUS_LABELS, CalendarBooking } from '@/lib/booking-types';
import { formatTime, money, orderTotal } from '@/lib/format';
import type { ServiceRef } from '@/lib/references';
import type { AdminShift } from '@/lib/admin-shifts';
import { IntakeAdminPicker } from '../admin-picker';
import { VehicleBlock } from './vehicle-block';
import { ClientSidePanel } from './client-side-panel';
import { OrderBlock } from './order-block';
import { BookingPass } from '@/modules/smartgate/booking-pass';
import { RecordNotes } from '../record-notes';

import {
  changeBookingStatusAction,
  createOrderFromBookingAction,
  recomputeDurationAction,
  restoreBookingAction,
  setBookingCommentAction,
} from './booking-actions';
import { callAction } from '@/lib/call-action';

/** The lifecycle actions offered from a card, mirroring the API's legal transitions. */
const STATUS_ACTIONS: Record<CalendarBooking['status'], Array<{ to: CalendarBooking['status']; label: string; kind: string }>> = {
  REQUEST: [
    { to: 'CONFIRMED', label: 'Подтвердить', kind: 'primary' },
    { to: 'CANCELLED', label: 'Отменить запись', kind: 'danger' },
  ],
  CONFIRMED: [
    { to: 'ARRIVED', label: 'Прибыл', kind: 'primary' },
    { to: 'NO_SHOW', label: 'Неявка', kind: '' },
    { to: 'CANCELLED', label: 'Отменить запись', kind: 'danger' },
  ],
  ARRIVED: [{ to: 'CANCELLED', label: 'Отменить запись', kind: 'danger' }],
  NO_SHOW: [],
  CANCELLED: [],
};

export function BookingDetail({
  booking,
  services,
  shift,
  today,
  isAdmin,
  onClose,
}: {
  booking: CalendarBooking;
  services: ServiceRef[];
  shift: AdminShift;
  today: string;
  /** OWNER/ADMIN: the sheet carries the whole visit — the order block (money, «Готов», «Выдать»). */
  isAdmin: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [replacingVehicle, startReplacement] = useTransition();
  const [intakeChoice, setIntakeChoice] = useState<string>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const canLeave = () =>
    !sheet.current?.querySelector('[data-unsaved=true]') || window.confirm('Заметка не сохранена. Закрыть запись?');
  const closeSheet = () => {
    if (canLeave()) onClose();
  };
  // Карточка клиента сбоку — по кнопке, а не сразу: большинство открытий записи про время и статус,
  // и тянуть историю клиента на каждое было бы платой за то, что смотрят редко.
  const [showClient, setShowClient] = useState(false);
  const [clientRevision, setClientRevision] = useState(0);

  // Open-price lines on THIS booking (`Service.openPrice`) and which of them still have no stored
  // amount (`booking.openPrices`) — the API refuses to open the order until every one of these has a
  // price, so «Создать заказ» must collect them before it fires, not discover the 400 after.
  const openLineIds = booking.serviceIds.filter((id) => services.find((s) => s.id === id)?.openPrice);
  const unpricedOpenLineIds = openLineIds.filter((id) => !booking.openPrices.some((p) => p.serviceId === id));
  const [showAmountPrompt, setShowAmountPrompt] = useState(false);
  // Pre-filled from the booking's stored amounts where present (the admin can still correct one at the
  // door); blank for a line that was left «по осмотру» at booking time — that box is where REQUIRED
  // actually bites, unlike the booking sheet it was typed in.
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(booking.openPrices.map((p) => [p.serviceId, p.price])),
  );
  const amountsReady = openLineIds.every((id) => (amounts[id] ?? '').trim() !== '');

  // The sheet reads like a receipt, not a form: what was ordered, what each line costs for THIS car,
  // and what it adds up to. Salon software (GlossGenius) puts exactly this beside the calendar,
  // because it is the question the admin actually has open when the client is standing there.
  // A service with no price for the car's vehicle class shows a dash rather than a confident zero.
  // An OPEN-price service (`Service.openPrice`) has no class matrix at all — its line reads from
  // `booking.openPrices` (the amount the admin typed at booking time) and, absent an entry there,
  // shows «цена по осмотру» — a different reason for "no number" than a missing vehicle-class price, so
  // it does NOT trip the «сумма неполная» note below (that note is about the class matrix only).
  const vehicleClass = booking.vehicle?.vehicleClass ?? null;
  const lines = booking.serviceIds.map((id) => {
    const service = services.find((s) => s.id === id);
    const isOpen = service?.openPrice ?? false;
    const price = isOpen
      ? booking.openPrices.find((p) => p.serviceId === id)?.price ?? null
      : (vehicleClass ? service?.prices.find((p) => p.vehicleClass === vehicleClass)?.price : undefined) ?? null;
    return { id, name: service?.name ?? 'Услуга удалена', price, isOpen };
  });
  // The app's money, not a local one. The local formatter here used `toLocaleString` (a different
  // group separator, so the receipt's digits did NOT line up with the rest of the app — on the one
  // screen whose CSS insists that they must) and it summed prices as FLOATS, which the project's own
  // rule forbids: money that has to be exact never becomes a float on the way to a person's eyes.
  // An open line with no typed amount contributes nothing to the sum — it is priced later, not zero.
  const priced = lines.filter((l): l is (typeof l & { price: string }) => l.price !== null);
  const total = orderTotal({ discountAmount: '0', items: priced.map((l) => ({ price: l.price, qty: 1 })) });
  // Only a FIXED service missing its vehicle-class price counts toward the «неполная сумма» warning — an
  // unpriced OPEN line is explained by its own «цена по осмотру» label, not by this note.
  const missingFixed = lines.filter((l) => !l.isOpen && l.price === null).length;

  // `keepOpen`: «Прибыл» (20.11) — the arrival opens the order, and the next steps (Готов, оплата,
  // выдача) are in this same sheet, so it stays open and re-reads the grid instead of closing.
  const run = (work: () => Promise<{ error: string } | void>, keepOpen = false) => {
    if (!keepOpen && !canLeave()) return;
    setError(null);
    startTransition(async () => {
      const res = await callAction(work);
      if (res?.error) setError(res.error);
      else if (keepOpen) router.refresh();
      else onClose(); // success either redirected (create order) or revalidated the grid
    });
  };

  const actions = STATUS_ACTIONS[booking.status];
  const canOpenOrder = booking.order !== null;
  const canCreateOrder = booking.status === 'ARRIVED' && booking.order === null;

  return (
    <SheetBackdrop onClose={closeSheet} className={showClient && booking.client ? 'has-side' : undefined}>
      <div className="sheet" ref={sheet}>
        <div className="sheet-h">
          <h2>Запись</h2>
          <button className="btn small" type="button" onClick={closeSheet}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span className={`pill st-${booking.status.toLowerCase()}`}>{BOOKING_STATUS_LABELS[booking.status]}</span>
            {booking.startsAt && booking.endsAt && (
              <span className="row" style={{ gap: '.5rem', alignItems: 'baseline' }}>
                <span className="tnum faint">
                  {formatTime(booking.startsAt)}–{formatTime(booking.endsAt)}
                </span>
                {/* Растянутая запись перестаёт слушать прайс, и сказать об этом надо вслух: иначе
                    админ будет добавлять услуги и не понимать, почему время не меняется. Кнопка —
                    единственный способ вернуть расчёт. */}
                {booking.endsAtManual && (
                  <>
                    <span className="faint">время поставлено вручную</span>
                    {/* Кнопка только там, где есть из чего считать: у записи без услуг пересчёт
                        невозможен по определению, и API отвечает отказом. Предлагать действие, которое
                        не может получиться, — тот же обман, что и кнопка «Указать машину» у заявки
                        гостя. */}
                    {booking.serviceIds.length > 0 && (
                    <button
                      className="btn small"
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        setError(null);
                        startTransition(async () => {
                          const res = await callAction(() => recomputeDurationAction(booking.id));
                          if (res?.error) setError(res.error);
                        });
                      }}
                    >
                      Посчитать по услугам
                    </button>
                    )}
                  </>
                )}
              </span>
            )}
          </div>

          <dl className="deflist">
            <dt>Клиент</dt>
            <dd>
              {booking.client?.name ?? 'Без клиента'}
              {booking.client?.phone ? <span className="faint"> · {booking.client.phone}</span> : ''}
              {booking.client && (
                <button
                  className="btn small"
                  type="button"
                  style={{ marginLeft: '.6rem' }}
                  aria-expanded={showClient}
                  onClick={() => setShowClient((v) => !v)}
                >
                  {showClient ? 'Скрыть карточку' : 'Карточка клиента'}
                </button>
              )}
            </dd>
          </dl>

          {/* Машина живёт своим блоком: у неё три действия (назвать, поправить, заменить) и свои
              запреты, а карточка записи и без того длинная. */}
          <VehicleBlock booking={booking} disabled={pending || replacingVehicle} onError={setError}
            onAttach={(work) => {
              const unsaved = sheet.current?.querySelector('[data-vehicle-note] [data-unsaved=true]');
              if (unsaved && !window.confirm('Заметка о машине не сохранена. Заменить машину?')) return;
              startReplacement(work);
            }} />

          <p className="faint">
            Пост: {booking.post?.name ?? 'не назначен'} · Мастер: {booking.master?.name ?? 'не назначен'}
          </p>

          <div inert={pending}>
            <RecordNotes vehicle={booking.vehicle} client={booking.client} visit={booking.comment}
              editPermanent={isAdmin} vehicleBusy={replacingVehicle} saveVisitAction={setBookingCommentAction.bind(null, booking.id)} />
          </div>
          {isAdmin && booking.order && (
            <OrderBlock key={booking.order.id} orderId={booking.order.id} admins={shift.admins}
              onOrderChanged={() => setClientRevision((revision) => revision + 1)} />
          )}
          {lines.length > 0 && (
            <div className="receipt">
              <div className="sheet-s">Состав</div>
              {lines.map((l) => (
                <div className="rline" key={l.id}>
                  <span>{l.name}</span>
                  <span className="tnum">
                    {l.price !== null ? (
                      money(l.price)
                    ) : l.isOpen ? (
                      <span className="muted">цена по осмотру</span>
                    ) : vehicleClass === null ? (
                      // Причина, а не прочерк: цены нет не потому, что услуга без прайса, а потому что
                      // неизвестен класс кузова — то есть машина. Прочерк отправил бы админа искать
                      // ошибку в прайсе.
                      <span className="muted">цена после уточнения машины</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </span>
                </div>
              ))}
              {priced.length > 0 && (
                <div className="rtotal">
                  <span>Итого</span>
                  <span className="tnum">{money(total)}</span>
                </div>
              )}
              {missingFixed > 0 && (
                <p className="faint" style={{ marginTop: '.4rem' }}>
                  {vehicleClass === null
                    ? 'Сумма появится, когда укажете машину: цены зависят от класса кузова.'
                    : 'Часть услуг без цены для этого класса кузова — сумма неполная.'}
                </p>
              )}
            </div>
          )}

          {isAdmin && booking.status === 'CONFIRMED' && !booking.order && (
            <IntakeAdminPicker shift={shift} today={today} choice={intakeChoice} onPick={setIntakeChoice} disabled={pending} />
          )}

          {isAdmin && booking.order && (booking.status === 'CANCELLED' || booking.status === 'NO_SHOW') && (
            <p className="banner stale" role="status" style={{ marginTop: '.6rem' }}>
              Связанный заказ сохранён. Его можно открыть и проверить оплату.
            </p>
          )}

        </div>

        <div className="sheet-f" style={{ flexWrap: 'wrap' }}>
          {canOpenOrder ? (
            <Link className="btn primary" href={`/orders/${booking.order!.id}`}>
              Открыть заказ
            </Link>
          ) : canCreateOrder && showAmountPrompt ? (
            // At least one open-price line has no stored amount — collect it here rather than let the
            // API's 400 be the first the admin hears of it. Fields for EVERY open line, not just the
            // missing ones, so a stored amount is visible and correctable at the same moment.
            <div className="row" style={{ flexWrap: 'wrap', alignItems: 'center', gap: '.5rem' }}>
              {openLineIds.map((id) => {
                const svc = services.find((s) => s.id === id);
                return (
                  <span key={id} className="chosen-open-price">
                    <span className="faint">{svc?.name ?? 'Услуга'}:</span>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      className="nospin"
                      aria-label={`Сумма за «${svc?.name ?? 'услугу'}», ₽`}
                      placeholder={svc?.priceFrom ? `от ${money(svc.priceFrom)}` : 'сумма, ₽'}
                      value={amounts[id] ?? ''}
                      onChange={(e) => setAmounts({ ...amounts, [id]: e.target.value })}
                    />
                  </span>
                );
              })}
              <button
                className="btn primary"
                type="button"
                disabled={pending || !amountsReady}
                onClick={() =>
                  run(() =>
                    createOrderFromBookingAction(
                      booking.id,
                      openLineIds.map((id) => ({ serviceId: id, price: Number(amounts[id]) })),
                    ),
                  )
                }
              >
                {pending ? 'Создаём…' : 'Подтвердить сумму и создать заказ'}
              </button>
              {!amountsReady && <span className="danger-text">укажите сумму за все услуги</span>}
            </div>
          ) : canCreateOrder && !booking.vehicle ? (
            // Машина — единственное, чего заказу не хватает, и просить её надо ЗДЕСЬ, в предложении,
            // а не отказом API. Блок «Машина» выше по листу — то самое место, где её называют.
            <span className="danger-text">
              Укажите машину в блоке «Машина» выше — без неё заказ открыть нельзя.
            </span>
          ) : canCreateOrder ? (
            <button
              className="btn primary"
              type="button"
              disabled={pending}
              onClick={() => {
                // Every open line already has an amount (or there are none) — open straight away, same
                // one click as before. Otherwise reveal the prompt above instead of letting the API 400.
                if (unpricedOpenLineIds.length > 0) setShowAmountPrompt(true);
                else run(() => createOrderFromBookingAction(booking.id));
              }}
            >
              {pending ? 'Создаём…' : 'Создать заказ'}
            </button>
          ) : null}

          {isAdmin && <BookingPass booking={booking} pending={pending} run={run} />}

          <div className="row" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
            {isAdmin && booking.status === 'CANCELLED' ? (
              booking.cancelledFrom ? (
                <>
                  {booking.cancelledFrom === 'ARRIVED' && !booking.order && (
                    <span className="faint">Вернётся только запись. Удалённые работы и заказ не восстановятся.</span>
                  )}
                  <button className="btn small" type="button" disabled={pending} onClick={() => run(() => restoreBookingAction(booking.id))}>
                    Восстановить запись
                  </button>
                </>
              ) : <span className="faint">Прежний статус не сохранён. Для восстановления обратитесь к администратору системы.</span>
            ) : confirmCancel ? (
              <div role="group" aria-label="Подтверждение отмены">
                <p>Отменить запись? Она исчезнет из календаря и освободит время.</p>
                {booking.order && <p>Заказ с оплатой или документами сохранится. Пустой заказ или работы этой записи могут быть удалены.</p>}
                <div className="row">
                  <button className="btn small danger" type="button" disabled={pending} onClick={() => run(() => changeBookingStatusAction(booking.id, 'CANCELLED'))}>
                    Да, отменить запись
                  </button>
                  <button className="btn small" type="button" autoFocus disabled={pending} onClick={() => setConfirmCancel(false)}>Оставить запись</button>
                </div>
              </div>
            ) : actions.length === 0 ? (
              <span className="faint">Запись завершена.</span>
            ) : (
              actions.map((a) => (
                <button
                  key={a.to}
                  className={`btn small ${a.kind}`}
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (a.to === 'CANCELLED') {
                      setConfirmCancel(true);
                      return;
                    }
                    const arriving = a.to === 'ARRIVED';
                    run(() => changeBookingStatusAction(booking.id, a.to, arriving ? intakeChoice : undefined), arriving);
                  }}
                >
                  {a.label}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
      {showClient && booking.client && (
        <ClientSidePanel key={`${booking.client.id}:${clientRevision}`} client={booking.client} onClose={() => setShowClient(false)} />
      )}
    </SheetBackdrop>
  );
}
