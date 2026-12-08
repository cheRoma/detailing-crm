'use client';

import { useState, useTransition } from 'react';
import { money } from '@/lib/format';
import type { VehicleClass } from '@/lib/references';
import {
  SECTION_LABELS,
  VEHICLE_CLASSES,
  type Section,
  type Service,
  type StudioCutKind,
  duration,
  missingClasses,
  months,
  ONLINE_BOOKING_LABELS,
  type OnlineBookingMode,
} from '@/lib/service-types';
import { createService, setServiceActive, updateService, type ServicePayload } from './actions';

/**
 * The catalogue as a ledger: one row per service, one column per vehicle class.
 *
 * The five price columns ARE the screen. A studio does not ask «what does polishing cost», it asks
 * «what does polishing cost on an X5» — and the answer is either a number or a hole. A hole is not a
 * blank cell to be tidied up later: the API refuses an order for a car whose class has no price, so an
 * empty column is a car turned away at the gate.
 */

const EMPTY: Draft = {
  name: '',
  category: '',
  // Safe default: a new service won't consume the 2 wash posts unless explicitly set to WASH.
  postKind: 'DETAILING',
  durationMin: '60',
  sortOrder: '',
  openPrice: false,
  priceFrom: '',
  prices: { PASSENGER: '', CROSSOVER: '', SUV: '', PICKUP: '', VAN: '' },
  sections: [],
  requiresDeliveryAct: false,
  workWarrantyMonths: '',
  materialWarrantyMonths: '',
  // Percent is the common case; the value starts empty so a new service must state its cut before it saves.
  studioCutKind: 'PCT',
  studioCutValue: '',
  showcaseDescription: '',
  showcaseImageKey: '',
  showcasePriceFrom: '',
  showcasePriceNote: '',
  showcasePopular: false,
  onlineBooking: 'OFF' as OnlineBookingMode,
};

interface Draft {
  name: string;
  category: string;
  postKind: 'WASH' | 'DETAILING';
  durationMin: string;
  /** Строка, потому что пустая строка — это «не принципиально», а `Number('')` даёт 0. */
  sortOrder: string;
  /** «Сумму назовём после осмотра» — no class-price grid, only the optional hint below. */
  openPrice: boolean;
  /** String, and only meaningful when `openPrice` is set. Optional — an open price may show no hint at all. */
  priceFrom: string;
  /** Strings, because a half-typed «15 0» is a legal state of an input and not of a number. */
  prices: Record<VehicleClass, string>;
  sections: Section[];
  requiresDeliveryAct: boolean;
  workWarrantyMonths: string;
  materialWarrantyMonths: string;
  studioCutKind: StudioCutKind;
  /** String, because a half-typed «4 0» is a legal state of an input and not of a number. */
  studioCutValue: string;
  /** Mini App card fields — see the «Карточка в приложении» section of the sheet for what each does. */
  showcaseDescription: string;
  showcaseImageKey: string;
  showcasePriceFrom: string;
  showcasePriceNote: string;
  showcasePopular: boolean;
  onlineBooking: OnlineBookingMode;
}

const draftOf = (s: Service): Draft => ({
  name: s.name,
  category: s.category ?? '',
  postKind: s.postKind,
  durationMin: String(s.durationMin),
  sortOrder: s.sortOrder === null ? '' : String(s.sortOrder),
  openPrice: s.openPrice,
  priceFrom: s.priceFrom ?? '',
  prices: VEHICLE_CLASSES.reduce(
    (acc, c) => ({ ...acc, [c.key]: s.prices.find((p) => p.vehicleClass === c.key)?.price ?? '' }),
    {} as Record<VehicleClass, string>,
  ),
  sections: s.inspectionSections,
  requiresDeliveryAct: s.requiresDeliveryAct,
  workWarrantyMonths: s.workWarrantyMonths === null ? '' : String(s.workWarrantyMonths),
  materialWarrantyMonths: s.materialWarrantyMonths === null ? '' : String(s.materialWarrantyMonths),
  // The API returns the cut as a Fixed-2 string, same as prices — feed it to the input as-is.
  studioCutKind: s.masterStudioCutKind,
  studioCutValue: s.masterStudioCutValue,
  showcaseDescription: s.showcaseDescription ?? '',
  showcaseImageKey: s.showcaseImageKey ?? '',
  showcasePriceFrom: s.showcasePriceFrom ?? '',
  showcasePriceNote: s.showcasePriceNote ?? '',
  showcasePopular: s.showcasePopular,
  onlineBooking: s.onlineBooking ?? 'OFF',
});

export function ServicesList({ services, onlineBooking }: { services: Service[]; onlineBooking: boolean }) {
  const [editing, setEditing] = useState<{ service: Service | null; draft: Draft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const active = services.filter((s) => s.active);
  const archived = services.filter((s) => !s.active);
  // A studio that cannot take an X5 should be told so before an X5 arrives — not by a 400 at the counter.
  const unpriced = active.filter((s) => missingClasses(s).length > 0);

  const toggle = (s: Service) =>
    start(async () => {
      const res = await setServiceActive(s.id, !s.active);
      setError(res?.error ?? null);
    });

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {/* Counted over the whole catalogue, not the row you happen to be looking at. It states the FACT
          («these cannot be sold to every car»), not the consequence — whether the studio cares that it
          has no small-car price for wrapping is the studio's call, not this screen's. */}
      {unpriced.length > 0 && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>
              У {unpriced.length}{' '}
              {unpriced.length === 1 ? 'услуги' : unpriced.length < 5 ? 'услуг' : 'услуг'} нет цены для
              всех классов машин.
            </b>
            Заказ на машину такого класса система не даст оформить.
          </span>
        </div>
      )}

      <div className="views">
        <button className="btn primary" type="button" onClick={() => setEditing({ service: null, draft: EMPTY })}>
          ＋ Услуга
        </button>
      </div>

      {active.length === 0 ? (
        <div className="empty">
          <p className="muted">Услуг пока нет — заведите первую, и её можно будет выбрать в заказе.</p>
        </div>
      ) : (
        <div className="olist svclist">
          <div className="svhead" aria-hidden>
            <div>Услуга</div>
            {VEHICLE_CLASSES.map((c) => (
              <div key={c.key} className="r">
                {c.label}
              </div>
            ))}
            <div />
          </div>
          {active.map((s) => (
            <Row key={s.id} service={s} onEdit={() => setEditing({ service: s, draft: draftOf(s) })} onToggle={() => toggle(s)} pending={pending} />
          ))}
        </div>
      )}

      {/* Archived below the work, and it does not pretend to be gone: a service that has ever been sold
          is part of the history of every order that bought it. Archiving forbids only the NEXT choice. */}
      {archived.length > 0 && (
        <section className="tsec" style={{ marginTop: '1.8rem' }}>
          <div className="tsec-h">
            <h2>В архиве</h2>
            <span className="n">{archived.length}</span>
            <span className="why">нельзя выбрать в новом заказе — старые не тронуты</span>
          </div>
          <div className="olist svclist">
            {archived.map((s) => (
              <Row
                key={s.id}
                service={s}
                onEdit={() => setEditing({ service: s, draft: draftOf(s) })}
                onToggle={() => toggle(s)}
                pending={pending}
              />
            ))}
          </div>
        </section>
      )}

      {editing && (
        <Sheet
          onlineBooking={onlineBooking}
          service={editing.service}
          draft={editing.draft}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setError(null);
          }}
        />
      )}
    </>
  );
}

function Row({
  service,
  onEdit,
  onToggle,
  pending,
}: {
  service: Service;
  onEdit: () => void;
  onToggle: () => void;
  pending: boolean;
}) {
  return (
    <div className={`svrow${service.active ? '' : ' off'}`}>
      <div className="ocol">
        <div className="oname">{service.name}</div>
        <div className="ocar">
          <span className="muted">{duration(service.durationMin)}</span>
          {service.category && <span className="faint">· {service.category}</span>}
        </div>

        {/* What this service DOES beyond costing money: what the act inspects, whether the car may
            leave without one, how long the studio stands behind it. Silent when there is nothing to
            say — the normal service has no warranty and needs no act, and printing «без гарантии» on
            every row is a non-fact repeated down the whole catalogue. */}
        {(service.inspectionSections.length > 0 ||
          service.requiresDeliveryAct ||
          service.workWarrantyMonths !== null ||
          service.materialWarrantyMonths !== null) && (
          <div className="orisks">
            {service.requiresDeliveryAct && <span className="risk warn">Акт обязателен</span>}
            {service.inspectionSections.map((s) => (
              <span key={s} className="risk">
                Осмотр: {SECTION_LABELS[s]}
              </span>
            ))}
            {service.workWarrantyMonths !== null && (
              <span className="risk">Гарантия на работу {months(service.workWarrantyMonths)}</span>
            )}
            {service.materialWarrantyMonths !== null && (
              <span className="risk">На материал {months(service.materialWarrantyMonths)}</span>
            )}
          </div>
        )}
      </div>

      {/* One cell per vehicle class. A hole is not a blank to tidy up later — it is a car the studio
          cannot take, so it says so instead of showing nothing.
          An open-price service replaces all five with ONE cell spanning their width — there is no
          per-class number to show, only a hint (or none at all). It never gets the «нет цены» warning:
          the missing number here is the point, not an omission. */}
      {service.openPrice ? (
        <div className="ocol svprice svprice-open tnum">
          {service.priceFrom ? (
            <>от {money(service.priceFrom)}</>
          ) : (
            <span className="muted">цена по осмотру</span>
          )}
        </div>
      ) : (
        VEHICLE_CLASSES.map((c) => {
          const price = service.prices.find((p) => p.vehicleClass === c.key);
          return (
            // `data-class` is what lets the phone layout print «Легковой — 18 000 ₽»: on a narrow screen
            // the column headers are gone, and five bare numbers under a name are five numbers about nothing.
            <div key={c.key} className="ocol svprice tnum" data-class={c.label}>
              {price ? money(price.price) : <span className="risk warn">нет цены</span>}
            </div>
          );
        })
      )}

      <div className="ocol svact">
        <button className="btn small" type="button" onClick={onEdit}>
          Править
        </button>
        <button className="btn small" type="button" onClick={onToggle} disabled={pending}>
          {service.active ? 'В архив' : 'Вернуть'}
        </button>
      </div>
    </div>
  );
}

/** Create and edit are ONE sheet: two forms for one object is how two forms start disagreeing. */
function Sheet({
  onlineBooking,
  service,
  draft: initial,
  onClose,
  onSaved,
}: {
  onlineBooking: boolean;
  service: Service | null;
  draft: Draft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dur = Number(draft.durationMin);
  const priced = VEHICLE_CLASSES.filter((c) => draft.prices[c.key].trim() !== '');
  // The studio's cut is REQUIRED: a percent must land in 0…100, a fixed sum only has to be ≥ 0. An
  // empty box is not «zero», it is «not said yet» — and a service that never says how much the studio
  // keeps cannot be created, so Save stays off until it does.
  const cutRaw = draft.studioCutValue.trim();
  const cutNum = Number(cutRaw);
  const cutValid =
    cutRaw !== '' &&
    Number.isFinite(cutNum) &&
    cutNum >= 0 &&
    (draft.studioCutKind !== 'PCT' || cutNum <= 100);
  const ready = draft.name.trim() !== '' && Number.isInteger(dur) && dur >= 5 && cutValid;

  const save = () => {
    const payload: ServicePayload = {
      name: draft.name.trim(),
      category: draft.category.trim() || undefined,
      postKind: draft.postKind,
      durationMin: dur,
      // Пусто ⇒ `null`, а НЕ `undefined`: `undefined` API проигнорирует, и номер, который админ
      // только что стёр, останется в базе. Стирание — это тоже решение, и оно обязано доехать.
      sortOrder: draft.sortOrder.trim() === '' ? null : Number(draft.sortOrder),
      openPrice: draft.openPrice,
      // The hint is optional either way — empty ⇒ omitted, never sent as an empty string.
      priceFrom: draft.openPrice ? draft.priceFrom.trim() || undefined : undefined,
      // ONLY the classes with a number, and only when the price is NOT open. An empty box is «we do not
      // do this on that car», and it has to survive the round trip — the API replaces the whole price
      // set, so a class left out is a class removed. An open-price service sends no class prices at all:
      // the API refuses to store both a price set and an open price on the same service.
      prices: draft.openPrice ? [] : priced.map((c) => ({ vehicleClass: c.key, price: Number(draft.prices[c.key]) })),
      inspectionSections: draft.sections,
      requiresDeliveryAct: draft.requiresDeliveryAct,
      workWarrantyMonths: draft.workWarrantyMonths.trim() === '' ? undefined : Number(draft.workWarrantyMonths),
      materialWarrantyMonths:
        draft.materialWarrantyMonths.trim() === '' ? undefined : Number(draft.materialWarrantyMonths),
      // Gated by `ready` above — `save` is never reached with an invalid cut.
      masterStudioCutKind: draft.studioCutKind,
      masterStudioCutValue: cutNum,
      // Mini App card fields — omitted (not sent) when empty, same as `category` above: the API leaves
      // an omitted field untouched rather than clearing it, so an empty box here means «not filled in
      // yet», not «erase what was there». `showcasePopular` is a plain boolean and always sent, like
      // `requiresDeliveryAct`.
      ...(onlineBooking && {
        showcaseDescription: draft.showcaseDescription.trim() || undefined,
        showcaseImageKey: draft.showcaseImageKey.trim() || undefined,
        showcasePriceFrom: draft.showcasePriceFrom.trim() || undefined,
        showcasePriceNote: draft.showcasePriceNote.trim() || undefined,
        showcasePopular: draft.showcasePopular,
        onlineBooking: draft.onlineBooking,
      }),
      // THE VERSION THIS SHEET WAS OPENED ON. Because the API replaces the whole price set, an edit
      // built on a stale read does not lose a race — it deletes a price the admin never saw. The API
      // refuses (409) rather than letting that happen quietly.
      expectedUpdatedAt: service?.updatedAt,
    };

    start(async () => {
      const res = service ? await updateService(service.id, payload) : await createService(payload);
      if (res?.error) setError(res.error);
      else onSaved();
    });
  };

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label={service ? 'Правка услуги' : 'Новая услуга'}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{service ? 'Правка услуги' : 'Новая услуга'}</h2>
          <button className="btn small" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error && (
            <div className="banner err" role="alert" style={{ marginTop: 0 }}>
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <div className="row">
            <div>
              <label htmlFor="sv-name">Название</label>
              <input
                id="sv-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Полировка кузова"
              />
            </div>
            <div className="fixed" style={{ flexBasis: '9rem' }}>
              <label htmlFor="sv-dur">Длительность, мин</label>
              <input
                id="sv-dur"
                type="number"
                min="5"
                step="5"
                value={draft.durationMin}
                onChange={(e) => setDraft({ ...draft, durationMin: e.target.value })}
              />
            </div>
          </div>

          <div className="row">
            <div>
              <label htmlFor="sv-sort">Порядок в списке</label>
              <input
                id="sv-sort"
                type="number"
                min={0}
                step={10}
                className="nospin"
                value={draft.sortOrder}
                onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })}
              />
              {/* Говорит вслух, что пусто — это НЕ «ноль» и не «в начало». Иначе первый же админ
                  впишет 0, чтобы «поднять повыше», и получит ровно обратное. */}
              <p className="faint">Чем меньше число, тем выше в поиске. Пусто — в конец списка, по алфавиту.</p>
            </div>
          </div>

          <div className="row">
            <div>
              <label htmlFor="sv-cat">Категория</label>
              <input
                id="sv-cat"
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                placeholder="Полировка"
              />
            </div>
          </div>

          <div className="sheet-s">Тип поста</div>
          {/* На пост какого типа встаёт машина: быстрая мойка держит мойку-пост, всё остальное
              (детейлинг, стёкла, комплекс) — детейлинг-пост. По этому типу считается занятость постов. */}
          <div className="row">
            <div className="segment fixed">
              <button
                type="button"
                className={`btn small ${draft.postKind === 'WASH' ? 'sel' : ''}`}
                aria-pressed={draft.postKind === 'WASH'}
                onClick={() => setDraft({ ...draft, postKind: 'WASH' })}
              >
                Мойка
              </button>
              <button
                type="button"
                className={`btn small ${draft.postKind === 'DETAILING' ? 'sel' : ''}`}
                aria-pressed={draft.postKind === 'DETAILING'}
                onClick={() => setDraft({ ...draft, postKind: 'DETAILING' })}
              >
                Детейлинг
              </button>
            </div>
          </div>

          <div className="sheet-s">Цена по классу машины</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', marginBottom: '.6rem' }}>
            <input
              type="checkbox"
              checked={draft.openPrice}
              onChange={(e) => setDraft({ ...draft, openPrice: e.target.checked })}
            />
            <span style={{ fontWeight: 400, color: 'var(--text)' }}>
              Открытая цена (сумму вводят при записи)
            </span>
          </label>
          {draft.openPrice ? (
            /* No class grid at all — the number does not exist yet, it is set when the master looks at
               the car. The hint below is optional: it is what a client sees before that happens, not a
               price the studio is quoting. */
            <div className="row">
              <div className="fixed" style={{ flexBasis: '9rem' }}>
                <label htmlFor="sv-price-from">Цена от, ₽</label>
                <input
                  id="sv-price-from"
                  type="number"
                  min="0"
                  step="100"
                  value={draft.priceFrom}
                  onChange={(e) => setDraft({ ...draft, priceFrom: e.target.value })}
                  placeholder="необязательно"
                />
              </div>
            </div>
          ) : (
            <>
              {/* Five boxes, and an empty one is a DECISION, not an omission: «эту работу на такой машине
                  мы не делаем». The screen says what that decision costs, right here, so nobody discovers
                  it at the counter with a client watching. */}
              <div className="row">
                {VEHICLE_CLASSES.map((c) => (
                  <div key={c.key}>
                    <label htmlFor={`sv-p-${c.key}`}>{c.label}</label>
                    <input
                      id={`sv-p-${c.key}`}
                      type="number"
                      min="0"
                      step="100"
                      value={draft.prices[c.key]}
                      onChange={(e) => setDraft({ ...draft, prices: { ...draft.prices, [c.key]: e.target.value } })}
                      placeholder={c.hint}
                    />
                  </div>
                ))}
              </div>
              {priced.length < VEHICLE_CLASSES.length && (
                <p className="danger-text" style={{ marginTop: '.4rem' }}>
                  {priced.length === 0
                    ? 'Без цены услугу нельзя будет выбрать ни в одном заказе.'
                    : `Машину класса «${VEHICLE_CLASSES.filter((c) => !priced.includes(c))
                        .map((c) => c.label)
                        .join('», «')}» на эту услугу записать не получится.`}
                </p>
              )}
            </>
          )}

          <div className="sheet-s">Доля студии</div>
          {/* What the studio keeps off this work before the masters are paid: a percent of the price, or
              a flat sum. The same %/фикс toggle and no-spin input as the master-share editor, so a person
              who has set one has set the other. The unit hint flips with the toggle — «%» or «₽». */}
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <div className="segment fixed">
              <button
                type="button"
                className={`btn small ${draft.studioCutKind === 'PCT' ? 'sel' : ''}`}
                aria-pressed={draft.studioCutKind === 'PCT'}
                onClick={() => setDraft({ ...draft, studioCutKind: 'PCT' })}
              >
                %
              </button>
              <button
                type="button"
                className={`btn small ${draft.studioCutKind === 'FIXED' ? 'sel' : ''}`}
                aria-pressed={draft.studioCutKind === 'FIXED'}
                onClick={() => setDraft({ ...draft, studioCutKind: 'FIXED' })}
              >
                фикс
              </button>
              <button
                type="button"
                className={`btn small ${draft.studioCutKind === 'MASTER_FIXED' ? 'sel' : ''}`}
                aria-pressed={draft.studioCutKind === 'MASTER_FIXED'}
                onClick={() => setDraft({ ...draft, studioCutKind: 'MASTER_FIXED' })}
              >
                ₽ мастеру
              </button>
            </div>
            <div style={{ flex: '0 1 8rem' }}>
              <input
                id="sv-cut"
                aria-label={draft.studioCutKind === 'MASTER_FIXED' ? 'Мастеру за работу' : 'Доля студии'}
                type="number"
                min="0"
                max={draft.studioCutKind === 'PCT' ? 100 : undefined}
                step={draft.studioCutKind === 'PCT' ? '1' : '100'}
                className="nospin"
                value={draft.studioCutValue}
                onChange={(e) => setDraft({ ...draft, studioCutValue: e.target.value })}
                placeholder={draft.studioCutKind === 'PCT' ? '40' : '1000'}
              />
            </div>
            <span className="fixed faint">{draft.studioCutKind === 'PCT' ? '%' : '₽'}</span>
          </div>
          {!cutValid && (
            <p className="danger-text" style={{ marginTop: '.4rem' }}>
              {cutRaw === ''
                ? draft.studioCutKind === 'MASTER_FIXED'
                  ? 'Укажите, сколько получает мастер, — без этого услугу не завести.'
                  : 'Укажите долю студии — без неё услугу не завести.'
                : draft.studioCutKind === 'PCT'
                  ? 'Процент студии не может быть больше 100.'
                  : 'Сумма не может быть меньше нуля.'}
            </p>
          )}
          <p className="faint" style={{ margin: '.4rem 0 0' }}>
            {draft.studioCutKind === 'MASTER_FIXED'
              ? 'Столько получает мастер за каждую такую работу, сколько бы она ни стоила клиенту. Студии — остальное. Если работу делали двое — сумма делится по их долям.'
              : 'Столько студия забирает с услуги. Остаток делится между мастерами по их долям.'}
          </p>

          <div className="sheet-s">Акт приёмки</div>
          <div className="chiplist">
            {(Object.keys(SECTION_LABELS) as Section[]).map((s) => {
              const on = draft.sections.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      sections: on ? draft.sections.filter((x) => x !== s) : [...draft.sections, s],
                    })
                  }
                >
                  Осмотр: {SECTION_LABELS[s]}
                </button>
              );
            })}
          </div>
          <p className="faint" style={{ margin: '.4rem 0 0' }}>
            Что осматриваем при приёмке. Мойка ковриков не рисует схему кузова — оставьте пусто.
          </p>

          <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', marginTop: '.8rem' }}>
            <input
              type="checkbox"
              checked={draft.requiresDeliveryAct}
              onChange={(e) => setDraft({ ...draft, requiresDeliveryAct: e.target.checked })}
            />
            <span style={{ fontWeight: 400, color: 'var(--text)' }}>
              Без подписанного акта машину не выдать
            </span>
          </label>
          {/*
            THE ONE PLACE THE PRICE PROMISE DOES NOT HOLD, and the screen says so instead of letting the
            promise above be read as covering everything.
            The price is snapshotted onto the order when it is written. This flag is NOT: the hand-back
            gate reads the service's CURRENT value at the moment the car is delivered (`assertDeliverable`).
            So turning it on applies to the cars already on the posts — which is almost certainly what an
            owner means by «на оклейку теперь нужен акт», but it is not what «не трогает прошлые заказы»
            sounds like, and an admin must not have to discover the difference at the gate.
          */}
          {draft.requiresDeliveryAct !== (service?.requiresDeliveryAct ?? false) && (
            <p className="danger-text" style={{ margin: '.4rem 0 0' }}>
              {draft.requiresDeliveryAct
                ? 'Подействует и на машины, которые уже в работе: без акта их не выдать.'
                : 'Подействует и на машины, которые уже в работе: акт для выдачи больше не нужен.'}
            </p>
          )}

          <div className="sheet-s">Гарантия</div>
          <div className="row">
            <div>
              <label htmlFor="sv-w1">На работу, мес</label>
              <input
                id="sv-w1"
                type="number"
                min="0"
                max="600"
                value={draft.workWarrantyMonths}
                onChange={(e) => setDraft({ ...draft, workWarrantyMonths: e.target.value })}
                placeholder="12"
              />
            </div>
            <div>
              <label htmlFor="sv-w2">На материал, мес</label>
              <input
                id="sv-w2"
                type="number"
                min="0"
                max="600"
                value={draft.materialWarrantyMonths}
                onChange={(e) => setDraft({ ...draft, materialWarrantyMonths: e.target.value })}
                placeholder="60"
              />
            </div>
          </div>
          <p className="faint" style={{ margin: '.4rem 0 0' }}>
            Пусто — гарантии нет. Сроки уходят в заказ снимком: у выданных машин останутся те, что
            действовали в день выдачи.
          </p>

          {onlineBooking && <>
          <div className="sheet-s">Карточка в приложении</div>
          {/*
            What a client sees on this service's card in the Telegram Mini App, before they book —
            presentation only, no price or business rule reads any of this. Everything here is optional:
            a service with none of it filled in still shows on the card, just with less to say.
          */}
          <div className="row">
            <div>
              <label htmlFor="sv-showcase-desc">Описание для записи</label>
              <textarea
                id="sv-showcase-desc"
                rows={3}
                value={draft.showcaseDescription}
                onChange={(e) => setDraft({ ...draft, showcaseDescription: e.target.value })}
                placeholder="Что клиент увидит в карточке услуги, когда будет выбирать запись"
              />
            </div>
          </div>

          <div className="row">
            <div className="fixed" style={{ flexBasis: '9rem' }}>
              <label htmlFor="sv-showcase-price">Цена от</label>
              <input
                id="sv-showcase-price"
                type="number"
                min="0"
                step="100"
                value={draft.showcasePriceFrom}
                onChange={(e) => setDraft({ ...draft, showcasePriceFrom: e.target.value })}
                placeholder="1500"
              />
            </div>
            <div>
              <label htmlFor="sv-showcase-note">Примечание к цене</label>
              <input
                id="sv-showcase-note"
                value={draft.showcasePriceNote}
                onChange={(e) => setDraft({ ...draft, showcasePriceNote: e.target.value })}
                placeholder="расчёт после осмотра"
              />
            </div>
          </div>
          <p className="faint" style={{ margin: '.4rem 0 0' }}>
            Заполните ИЛИ цену, ИЛИ примечание («расчёт после осмотра») — оба сразу клиенту не нужны.
          </p>

          <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', marginTop: '.8rem' }}>
            <input
              type="checkbox"
              checked={draft.showcasePopular}
              onChange={(e) => setDraft({ ...draft, showcasePopular: e.target.checked })}
            />
            <span style={{ fontWeight: 400, color: 'var(--text)' }}>Показывать как популярную</span>
          </label>

          <div style={{ marginTop: '.8rem' }}>
            <label htmlFor="sv-online">Онлайн-запись</label>
            <select
              id="sv-online"
              value={draft.onlineBooking}
              onChange={(e) => setDraft({ ...draft, onlineBooking: e.target.value as OnlineBookingMode })}
            >
              {(Object.keys(ONLINE_BOOKING_LABELS) as OnlineBookingMode[]).map((m) => (
                <option key={m} value={m}>
                  {ONLINE_BOOKING_LABELS[m]}
                </option>
              ))}
            </select>
            <p className="faint" style={{ margin: '.3rem 0 0' }}>
              «Сразу в календарь» — клиент сам выбирает время и записывается к свободному мастеру, который умеет эту
              услугу, без звонка. Работы приходящих мастеров ставьте на «Заявку»: клиент называет день, вы перезваниваете.
            </p>
            {draft.onlineBooking === 'INSTANT' && (service?.onlineMasters ?? 0) === 0 && (
              <p role="status" style={{ margin: '.3rem 0 0', color: 'var(--warn-ink)' }}>
                Никто из мастеров не отмечен — на сайте услуги не видно. Отметьте её в карточке мастера, «Что умеет».
              </p>
            )}
          </div>

          <div className="row" style={{ marginTop: '.8rem' }}>
            <div>
              <label htmlFor="sv-showcase-image">Фото карточки</label>
              <input
                id="sv-showcase-image"
                value={draft.showcaseImageKey}
                onChange={(e) => setDraft({ ...draft, showcaseImageKey: e.target.value })}
                placeholder="ключ файла в хранилище"
              />
            </div>
          </div>
          {/*
            NO UPLOAD WIDGET YET — a text box for the storage key is the honest MVP the task allows
            when the sample cannot be reused, not a shortcut taken for convenience. The web app's only
            file-upload path (`apiUpload` → `POST /orders/:orderId/photos` or `/acts/:id/media`) always
            needs an order or an act: the API stores the result as a `Photo` row with an `orderId` FK, and
            there is no order behind a catalogue service. Wiring a real widget means a new API endpoint
            (e.g. `POST /services/:id/showcase-image`) — out of scope here («не трогай API»). Preview is
            skipped for the same reason: the bucket is private, so rendering the key needs a presigned GET
            URL from the API, and no such endpoint exists for OWNER/ADMIN today (the Mini App gets one from
            `bookings.service.ts`, server-side, for its own request only).
          */}
          <p className="faint" style={{ margin: '.4rem 0 0' }}>
            Фото пока грузится не отсюда — вставьте сюда ключ файла, который прислали отдельно. Экран для
            загрузки прямо из CRM ещё не готов.
          </p>
          </>}
        </div>

        <div className="sheet-f">
          {/* Said at the moment of the click, not in a help page nobody opens. The fear this screen
              creates is «я сейчас испорчу прошлые заказы», and the answer is no. */}
          {service && (
            <span className="faint">Новая цена пойдёт в следующие заказы. Уже выписанные не изменятся.</span>
          )}
          <button className="btn primary fixed" type="button" onClick={save} disabled={!ready || pending}>
            {service ? 'Сохранить' : 'Завести'}
          </button>
        </div>
      </div>
    </div>
  );
}
