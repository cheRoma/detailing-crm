'use client';

import { useEffect, useState, useTransition } from 'react';
import { PHONE_HINT, phoneAcceptable } from '@/lib/phone';
import type { ClientRef, ClientVehicleInput, VehicleClass, VehicleHit, VehicleRef } from '@/lib/references';
import { Plate } from './plate';
import { getClientAction, searchClientsAction, searchVehiclesByPlateAction } from './client-vehicle-actions';
import { carName } from '@/lib/vehicle';
import { VEHICLE_CLASSES, vehicleClassLabel } from '@/lib/service-types';
import { callAction, isActionFailure } from '@/lib/call-action';

/**
 * «Whose car, and which one» — the block that opens both the new-order modal and the new-booking
 * sheet.
 *
 * It existed twice, ~180 lines apiece, differing only in element ids and in whether an incoming
 * request pre-filled the name. Two copies of a form is not merely repetition: it is a mechanism. Every
 * fix to one of them was a fix the other silently missed — which is exactly how the two sheets ended
 * up disagreeing about what «selected» looks like and how money is formatted. One copy now, so there
 * is nowhere for them to drift apart to.
 *
 * The pair is a hook plus the fields it draws: the hook owns the state and hands the caller the three
 * things a sheet actually needs from it — is it filled in (`ready`), what class of car is this
 * (`vehicleClass`, which is what prices a service), and the payload fragment both endpoints take
 * (`toInput`).
 */

type Mode = 'pick' | 'new';
/**
 * Режим машины шире клиентского: у неё есть третье состояние — «пока не назвали».
 *
 * Это не пустая форма и не «новая машина без полей»: запись создаётся БЕЗ машины вовсе
 * (`Booking.vehicleId` null). Клиент звонит, называет время и не называет автомобиль; машину видят,
 * когда она заезжает. У заказа такого состояния нет — там машина уже в цеху.
 */
type VehicleMode = Mode | 'none';
type ClientDraft = { name: string; phone: string; type: 'INDIVIDUAL' | 'COMPANY' };
type VehicleDraft = { make: string; model: string; plate: string; vehicleClass: VehicleClass };

export interface ClientVehicle {
  clientMode: Mode;
  setClientMode: (m: Mode) => void;
  query: string;
  setQuery: (q: string) => void;
  results: ClientRef[];
  client: ClientRef | null;
  selectClient: (c: ClientRef) => void;
  clearClient: () => void;
  newClient: ClientDraft;
  setNewClient: (d: ClientDraft) => void;
  vehicleMode: VehicleMode;
  setVehicleMode: (m: VehicleMode) => void;
  /** Разрешено ли этой форме сказать «машина пока неизвестна». Решает вызывающий, не хук. */
  allowNoVehicle: boolean;
  vehicleId: string | null;
  setVehicleId: (id: string) => void;
  newVehicle: VehicleDraft;
  setNewVehicle: (d: VehicleDraft) => void;
  usingNewClient: boolean;
  effectiveVehicleMode: VehicleMode;
  pickedVehicle: VehicleRef | null;
  /** Cars we already know whose plate looks like the one being typed. */
  plateHits: VehicleHit[];
  /** Take a known car, and its owner with it: the whole form fills from a number. */
  adoptVehicle: (hit: VehicleHit) => void;
  /** Both halves are answered — the sheet may let its own submit button light up. */
  ready: boolean;
  /** What prices a service: the picked car's class, or the one being typed for a new car. */
  vehicleClass: VehicleClass | null;
  /** Only meaningful when `ready`. Shaped for POST /orders/walk-in and POST /bookings alike. */
  toInput: () => ClientVehicleInput;
}

/**
 * `prefill` comes from an incoming request's note: name and phone are known, so the form opens on «new».
 *
 * `allowNoVehicle` decides whether this form may say «машину пока не назвали». The booking sheet may
 * (a client rings up and books a time); the walk-in order sheet may NOT — that car is standing in the
 * bay, and an order without one cannot be priced or handed over.
 */
export function useClientVehicle(
  opts: {
    initialClient?: ClientRef | null;
    initialVehicleId?: string | null;
    prefill?: { name: string; phone: string };
    allowNoVehicle?: boolean;
  } = {},
): ClientVehicle {
  const { initialClient = null, prefill, allowNoVehicle = false } = opts;
  const [clientMode, setClientMode] = useState<Mode>(prefill ? 'new' : 'pick');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClientRef[]>([]);
  const [client, setClient] = useState<ClientRef | null>(initialClient);
  const [newClient, setNewClient] = useState<ClientDraft>({
    name: prefill?.name ?? '',
    phone: prefill?.phone ?? '',
    type: 'INDIVIDUAL',
  });

  const savedVehicle = initialClient?.vehicles.find((v) => v.id === opts.initialVehicleId);
  const [vehicleMode, setVehicleMode] = useState<VehicleMode>(
    savedVehicle ? 'pick' : initialClient && allowNoVehicle ? 'none' : 'new',
  );
  const [vehicleId, setVehicleId] = useState<string | null>(savedVehicle?.id ?? null);
  const [newVehicle, setNewVehicle] = useState<VehicleDraft>({ make: '', model: '', plate: '', vehicleClass: 'PASSENGER' });
  const [plateHits, setPlateHits] = useState<VehicleHit[]>([]);

  // The search gets a transition OF ITS OWN. Before, it borrowed the sheet's — the same one the submit
  // used — so for 300ms after every keystroke the sheet's own «Создать заказ» went disabled for no
  // reason the admin could see.
  const [, startSearch] = useTransition();

  // Debounced: one call after the typing settles, not one per keystroke. The empty query is never
  // searched (and stale hits stay hidden — the list below is gated on a non-empty query), so this
  // effect never sets state synchronously.
  useEffect(() => {
    if (clientMode !== 'pick') return;
    const q = query.trim();
    if (q.length === 0) return;
    const timer = setTimeout(() => {
      startSearch(async () => {
        // A search that did not get through shows nothing new rather than crashing the sheet.
        const hits = await callAction(() => searchClientsAction(q));
        if (!isActionFailure(hits)) setResults(hits);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, clientMode]);

  const usingNewClient = clientMode === 'new';
  // A brand-new client has no cars on file, so their car is always a new one — but «not named yet» is
  // not a garage, it is the absence of one, so that answer survives a new client unchanged.
  const effectiveVehicleMode: VehicleMode =
    usingNewClient && vehicleMode === 'pick' ? 'new' : vehicleMode;
  const pickedVehicle = client?.vehicles.find((v) => v.id === vehicleId) ?? null;

  // The plate being typed, against the cars we already know. Only while a car is being ENTERED — once
  // one is picked there is nothing to look up. Debounced like the client search, and silent under three
  // characters, because every plate in the yard contains a «7».
  //
  // The effect only FETCHES. It never clears — clearing is a setState in the effect body, which is an
  // extra render and a lint error for the same reason. Whether the list is shown at all is derived
  // below, from the same condition that decides whether to search.
  useEffect(() => {
    if (effectiveVehicleMode !== 'new') return;
    const p = newVehicle.plate.trim();
    if (p.length < 3) return;
    const timer = setTimeout(() => {
      startSearch(async () => {
        const hits = await callAction(() => searchVehiclesByPlateAction(p));
        if (!isActionFailure(hits)) setPlateHits(hits);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [newVehicle.plate, effectiveVehicleMode]);

  /** Derived, so a stale hit cannot linger under a plate that has since been cleared or picked. */
  const visiblePlateHits =
    effectiveVehicleMode === 'new' && newVehicle.plate.trim().length >= 3 ? plateHits : [];

  /**
   * A number is enough. The car is ours, so its owner, its model and its VEHICLE CLASS — the thing that
   * prices every service on the sheet — are already known, and the admin retypes none of it. The whole
   * client is refetched (not just the row the search returned) so adopting one car does not hide the
   * rest of that owner's garage.
   */
  const adoptVehicle = (hit: VehicleHit) => {
    if (!hit.client) return; // a car with no owner cannot fill in an owner
    startSearch(async () => {
      const full = await callAction(() => getClientAction(hit.client!.id));
      if (!full || isActionFailure(full)) return;
      setClient(full);
      setClientMode('pick');
      setVehicleMode('pick');
      setVehicleId(hit.id);
      setPlateHits([]);
    });
  };

  // A name is still all a new client NEEDS — a walk-in who will not leave a number is a real client.
  // But a phone that was TYPED and is not a phone must not be submittable: the API refuses it now
  // (`IsRuPhone`), and more to the point the client card renders a `tel:` link off this field, so
  // garbage here becomes a dead link an admin taps while standing next to the car. The demo stand
  // carried one: a client called «Мак» whose phone was «Че».
  const phoneOk = phoneAcceptable(newClient.phone);
  const clientReady = usingNewClient ? newClient.name.trim().length > 0 && phoneOk : client !== null;
  /**
   * Марки достаточно. Модель больше не требуется — именно она и блокировала запись: клиент по телефону
   * говорит «приеду на Тойоте», а форма ждала второе слово, которого он не сказал. «Пока неизвестна» —
   * законченный ответ, а не пустая форма: запись поедет вообще без машины.
   */
  const vehicleReady =
    effectiveVehicleMode === 'none'
      ? true
      : effectiveVehicleMode === 'new'
        ? newVehicle.make.trim().length > 0
        : pickedVehicle !== null;

  return {
    clientMode,
    setClientMode,
    query,
    setQuery,
    results,
    client,
    // Replacing a request's linked client invalidates its car. Let the admin pick from the new garage.
    selectClient: (c) => {
      setClient(c);
      setVehicleMode(c.vehicles.length > 0 ? 'pick' : 'new');
      setVehicleId(initialClient ? null : c.vehicles[0]?.id ?? null);
    },
    clearClient: () => {
      setClient(null);
      setVehicleId(null);
    },
    newClient,
    setNewClient,
    vehicleMode,
    setVehicleMode,
    vehicleId,
    setVehicleId,
    newVehicle,
    setNewVehicle,
    usingNewClient,
    allowNoVehicle,
    effectiveVehicleMode,
    pickedVehicle,
    plateHits: visiblePlateHits,
    adoptVehicle,
    ready: clientReady && vehicleReady,
    // Без машины класса НЕТ — и это не «Легковой по умолчанию»: цена, посчитанная по невиданной
    // машине, выглядит как ответ. Экран рисует прочерки, пока машину не назовут.
    vehicleClass:
      effectiveVehicleMode === 'none'
        ? null
        : effectiveVehicleMode === 'new'
          ? newVehicle.vehicleClass
          : (pickedVehicle?.vehicleClass ?? null),
    toInput: () => ({
      client: usingNewClient
        ? { create: { name: newClient.name.trim(), phone: newClient.phone.trim() || undefined, type: newClient.type } }
        : { id: client!.id },
      // Ключа `vehicle` в режиме «неизвестна» нет вовсе: API читает его отсутствие как «записать без
      // машины». Пустой объект означал бы «новая машина без полей» и был бы отвергнут.
      ...(effectiveVehicleMode === 'none'
        ? {}
        : {
            vehicle:
              effectiveVehicleMode === 'new'
                ? {
                    create: {
                      make: newVehicle.make.trim(),
                      model: newVehicle.model.trim() || undefined,
                      plate: newVehicle.plate.trim() || undefined,
                      vehicleClass: newVehicle.vehicleClass,
                    },
                  }
                : { id: pickedVehicle!.id },
          }),
    }),
  };
}

/**
 * `idPrefix` scopes the element ids to the sheet drawing them: two sheets are never open at once, but
 * ids are a document-wide namespace and a label points at exactly one of them. It is what keeps
 * «Марка» pointing at the right input.
 */
export function ClientVehicleFields({ cv, idPrefix }: { cv: ClientVehicle; idPrefix: string }) {
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      <h3 className="sheet-s">Клиент</h3>
      <div className="segment">
        <button
          type="button"
          className={`btn small ${cv.clientMode === 'pick' ? 'sel' : ''}`}
          onClick={() => cv.setClientMode('pick')}
        >
          Существующий
        </button>
        <button
          type="button"
          className={`btn small ${cv.clientMode === 'new' ? 'sel' : ''}`}
          onClick={() => cv.setClientMode('new')}
        >
          ＋ Новый
        </button>
      </div>

      {cv.clientMode === 'pick' ? (
        <div style={{ marginTop: '.6rem' }}>
          {cv.client ? (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <b>{cv.client.name}</b>
                {cv.client.phone ? <span className="faint"> · {cv.client.phone}</span> : ''}
              </span>
              <button type="button" className="btn small fixed" onClick={cv.clearClient}>
                Сменить
              </button>
            </div>
          ) : (
            <>
              <input
                placeholder="Поиск по имени или телефону"
                value={cv.query}
                onChange={(e) => cv.setQuery(e.target.value)}
                aria-label="Поиск клиента"
              />
              {cv.query.trim().length > 0 && cv.results.length > 0 && (
                <div className="picklist">
                  {cv.results.map((c) => (
                    <button key={c.id} type="button" className="pickitem" onClick={() => cv.selectClient(c)}>
                      {c.name}
                      {c.phone ? <span className="faint"> · {c.phone}</span> : ''}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="row" style={{ marginTop: '.6rem' }}>
          <div>
            <label htmlFor={id('name')}>Имя</label>
            <input
              id={id('name')}
              value={cv.newClient.name}
              onChange={(e) => cv.setNewClient({ ...cv.newClient, name: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor={id('phone')}>Телефон</label>
            <input
              id={id('phone')}
              value={cv.newClient.phone}
              onChange={(e) => cv.setNewClient({ ...cv.newClient, phone: e.target.value })}
              aria-invalid={!phoneAcceptable(cv.newClient.phone) || undefined}
            />
            {/* Speaks only when something was typed AND it is not a number. An empty field is not a
                mistake — it is a walk-in who did not leave one — and shouting at every blank field is
                how a form teaches people to type «000». */}
            {!phoneAcceptable(cv.newClient.phone) && <p className="danger-text">{PHONE_HINT}</p>}
          </div>
          <div>
            <label htmlFor={id('type')}>Тип</label>
            <select
              id={id('type')}
              value={cv.newClient.type}
              onChange={(e) =>
                cv.setNewClient({ ...cv.newClient, type: e.target.value as 'INDIVIDUAL' | 'COMPANY' })
              }
            >
              <option value="INDIVIDUAL">Физлицо</option>
              <option value="COMPANY">Юрлицо</option>
            </select>
          </div>
        </div>
      )}

      <h3 className="sheet-s">Машина</h3>
      {/* Сегмент показывается, когда есть из чего выбирать: гараж клиента ИЛИ право сказать «пока не
          знаю». Раньше он рисовался только у клиента с машинами — теперь третья кнопка нужна и новому. */}
      {((!cv.usingNewClient && cv.client && cv.client.vehicles.length > 0) || cv.allowNoVehicle) && (
        <div className="segment">
          {!cv.usingNewClient && cv.client && cv.client.vehicles.length > 0 && (
            <button
              type="button"
              className={`btn small ${cv.vehicleMode === 'pick' ? 'sel' : ''}`}
              onClick={() => cv.setVehicleMode('pick')}
            >
              Из гаража
            </button>
          )}
          <button
            type="button"
            className={`btn small ${cv.vehicleMode === 'new' ? 'sel' : ''}`}
            onClick={() => cv.setVehicleMode('new')}
          >
            ＋ Новая
          </button>
          {cv.allowNoVehicle && (
            <button
              type="button"
              className={`btn small ${cv.vehicleMode === 'none' ? 'sel' : ''}`}
              onClick={() => cv.setVehicleMode('none')}
            >
              Пока неизвестна
            </button>
          )}
        </div>
      )}

      {cv.effectiveVehicleMode === 'none' ? (
        // Не пустая форма и не заглушка: это ответ. Строка говорит, где закончится незнание, — чтобы
        // админ не искал потом, куда вписать приехавшую машину.
        <p className="muted" style={{ marginTop: '.6rem' }}>
          Запись создастся без машины. Марку, номер и класс кузова укажете в карточке записи, когда
          машина приедет.
        </p>
      ) : cv.effectiveVehicleMode === 'pick' && cv.client ? (
        <select
          style={{ marginTop: '.6rem' }}
          value={cv.vehicleId ?? ''}
          onChange={(e) => cv.setVehicleId(e.target.value)}
          aria-label="Машина клиента"
        >
          {cv.vehicleId === null && <option value="" disabled>Выберите машину</option>}
          {cv.client.vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {carName(v)}
              {v.plate ? ` · ${v.plate}` : ''} · {vehicleClassLabel(v.vehicleClass)}
            </option>
          ))}
        </select>
      ) : (
        <>
          {/* GOSNOMER FIRST, and not for tidiness: it is the move the job starts with. A car rolls in and
              the number on it is the first — often the only — thing anyone has. Typing it searches the
              cars we already know, and one click fills the owner, the model and the vehicle class that
              prices every service below. Nobody should type «BMW» to find a BMW they washed last month. */}
          <div className="row" style={{ marginTop: '.6rem' }}>
            <div className="f-plate">
              <label htmlFor={id('plate')}>Госномер</label>
              {/* A plate is not a word, and the browser was underlining it in red as if it were a typo —
                  at the exact moment an admin is copying it off a car. `autoCapitalize` gives a phone
                  keyboard that starts in caps; the uppercase itself is done in CSS, on the DISPLAY, and
                  deliberately not to the value: the app already draws every plate in caps (`splitPlate`),
                  so what is typed stays what was typed and what is seen is what will be shown. */}
              <input
                id={id('plate')}
                value={cv.newVehicle.plate}
                onChange={(e) => cv.setNewVehicle({ ...cv.newVehicle, plate: e.target.value })}
                placeholder="Е777КХ750"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </div>
            <div>
              <label htmlFor={id('make')}>Марка</label>
              <input
                id={id('make')}
                value={cv.newVehicle.make}
                onChange={(e) => cv.setNewVehicle({ ...cv.newVehicle, make: e.target.value })}
              />
            </div>
            <div>
              {/* Подпись говорит это ВСЛУХ. Пустое поле, которое молча пропускают, выглядит забытым; а
                  именно ожидание второго слова и мешало записать «приеду на Тойоте». */}
              <label htmlFor={id('model')}>
                Модель <span className="faint">— необязательно</span>
              </label>
              <input
                id={id('model')}
                value={cv.newVehicle.model}
                onChange={(e) => cv.setNewVehicle({ ...cv.newVehicle, model: e.target.value })}
              />
            </div>
            <div className="f-size">
              <label htmlFor={id('size')}>Класс</label>
              <select
                id={id('size')}
                value={cv.newVehicle.vehicleClass}
                onChange={(e) => cv.setNewVehicle({ ...cv.newVehicle, vehicleClass: e.target.value as VehicleClass })}
              >
                {VEHICLE_CLASSES.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {cv.plateHits.length > 0 && (
            <div className="picklist" style={{ marginTop: '.4rem' }}>
              {cv.plateHits.map((v) => (
                <button key={v.id} type="button" className="pickitem plateitem" onClick={() => cv.adoptVehicle(v)}>
                  {v.plate && <Plate plate={v.plate} />}
                  <span>
                    {carName(v)}
                  </span>
                  <span className="muted">
                    {v.client ? `· ${v.client.name}` : '· без владельца'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
