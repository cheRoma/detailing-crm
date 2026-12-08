'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Plate } from '@/app/plate';
import type { CalendarBooking } from '@/lib/booking-types';
import type { ClientRef, VehicleClass } from '@/lib/references';
import { VEHICLE_CLASSES } from '@/lib/service-types';
import { carName, NO_VEHICLE_LABEL } from '@/lib/vehicle';
import { getClientAction } from '@/app/client-vehicle-actions';
import { attachVehicleAction, setVehicleClassAction, updateVehicleAction } from './booking-actions';
import { callAction, isActionFailure } from '@/lib/call-action';

const classLabelOf = (c: VehicleClass): string => VEHICLE_CLASSES.find((v) => v.key === c)?.label ?? c;

type Draft = { make: string; model: string; plate: string; vehicleClass: VehicleClass };

const EMPTY: Draft = { make: '', model: '', plate: '', vehicleClass: 'PASSENGER' };

/**
 * «Какая машина заехала» — та половина отзыва студии, которой не было.
 *
 * Три разных действия живут рядом, потому что у стойки это один вопрос:
 *  • машины нет — назвать её (новую или из гаража клиента);
 *  • машина есть, но в ней ошибка или не хватает модели — поправить ЭТУ;
 *  • приехала другая — прицепить ДРУГУЮ.
 *
 * Разница между двумя последними не косметическая: акт приёмки не хранит снимка машины, поэтому
 * правка марки переписала бы подписанный документ. API это запрещает, а экран называет обходной путь
 * заранее — кнопкой «Другая машина», а не только отказом постфактум.
 */
export function VehicleBlock({
  booking,
  disabled,
  onError,
  onAttach,
}: {
  booking: CalendarBooking;
  disabled: boolean;
  onError: (message: string | null) => void;
  onAttach: (work: () => Promise<void>) => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'attach'>('view');
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [garage, setGarage] = useState<ClientRef['vehicles'] | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || disabled;

  const vehicle = booking.vehicle;
  /** У заказа цены — застывший снимок, поэтому класс там меняется только вместе с пересчётом. */
  const hasOrder = booking.order !== null;

  const run = (
    work: () => Promise<{ error: string } | void>, after?: () => void,
    start: (work: () => Promise<void>) => void = startTransition,
  ) => {
    start(async () => {
      onError(null);
      const res = await callAction(work);
      if (res?.error) onError(res.error);
      else after?.();
    });
  };

  /** Гараж клиента подгружается по требованию: он нужен только тому, кто нажал «Другая машина». */
  const openAttach = (prefill: Draft) => {
    setDraft(prefill);
    setMode('attach');
    setGarage(null);
    if (!booking.client) return;
    const clientId = booking.client.id;
    startTransition(async () => {
      const full = await callAction(() => getClientAction(clientId));
      // Не долетело — просто останется форма новой машины: гараж здесь удобство, а не условие.
      if (full && !isActionFailure(full)) setGarage(full.vehicles.filter((v) => v.id !== vehicle?.id));
    });
  };

  const attach = (replacement: Parameters<typeof attachVehicleAction>[1]) =>
    run(() => attachVehicleAction(booking.id, replacement), () => setMode('view'), onAttach);

  const saveNew = () => attach({ create: {
    make: draft.make.trim(),
    model: draft.model.trim() || undefined,
    plate: draft.plate.trim() || undefined,
    vehicleClass: draft.vehicleClass,
  } });

  const saveEdit = () =>
    run(
      () =>
        updateVehicleAction(vehicle!.id, {
          make: draft.make.trim(),
          // Стёртое поле — это «модели нет», а не пустая строка: одно значение на оба смысла.
          model: draft.model.trim() || null,
          plate: draft.plate.trim() || null,
        }),
      () => setMode('view'),
    );

  const fields = (
    <div className="row" style={{ marginTop: '.6rem' }}>
      <div className="f-plate">
        <label htmlFor="bv-plate">Госномер</label>
        <input
          id="bv-plate"
          value={draft.plate}
          onChange={(e) => setDraft({ ...draft, plate: e.target.value })}
          placeholder="Е777КХ750"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </div>
      <div>
        <label htmlFor="bv-make">Марка</label>
        <input id="bv-make" value={draft.make} onChange={(e) => setDraft({ ...draft, make: e.target.value })} />
      </div>
      <div>
        <label htmlFor="bv-model">
          Модель <span className="faint">— необязательно</span>
        </label>
        <input id="bv-model" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
      </div>
      {mode === 'attach' && (
        <div className="f-size">
          <label htmlFor="bv-class">Класс</label>
          <select
            id="bv-class"
            value={draft.vehicleClass}
            onChange={(e) => setDraft({ ...draft, vehicleClass: e.target.value as VehicleClass })}
          >
            {VEHICLE_CLASSES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  if (mode !== 'view') {
    const saving = mode === 'attach' ? saveNew : saveEdit;
    return (
      <div style={{ marginTop: '.4rem' }}>
        {mode === 'attach' && garage && garage.length > 0 && (
          <div className="picklist">
            {garage.map((v) => (
              <button
                key={v.id}
                type="button"
                className="pickitem"
                disabled={busy}
                onClick={() => attach({ id: v.id })}
              >
                {carName(v)}
                {v.plate ? <span className="faint"> · {v.plate}</span> : ''}
                <span className="faint"> · {classLabelOf(v.vehicleClass)}</span>
              </button>
            ))}
          </div>
        )}
        {fields}
        <div className="row" style={{ marginTop: '.5rem', justifyContent: 'flex-end' }}>
          <button className="btn small" type="button" disabled={busy} onClick={() => setMode('view')}>
            Отмена
          </button>
          <button
            className="btn small primary"
            type="button"
            disabled={busy || draft.make.trim().length === 0}
            onClick={saving}
          >
            {pending ? 'Сохраняем…' : 'Сохранить машину'}
          </button>
        </div>
      </div>
    );
  }

  if (!vehicle) {
    return (
      <div className="row" style={{ marginTop: '.4rem', alignItems: 'center', gap: '.6rem' }}>
        <span className="muted">{NO_VEHICLE_LABEL}</span>
        {/* У заявки гостя клиента ещё НЕТ, а машина заводится в гараже клиента: `PATCH /bookings/:id`
            требует `clientId` раньше, чем доходит до машины. Кнопка здесь открывала бы форму, которая
            не может сохраниться ни при каком заполнении, — тупик, о котором админ узнаёт последним.
            Клиент появляется при подтверждении заявки, там же указывается и машина. */}
        {booking.client ? (
          <button className="btn small" type="button" disabled={busy} onClick={() => openAttach(EMPTY)}>
            Указать машину
          </button>
        ) : (
          <span className="faint">Машина указывается при подтверждении заявки — вместе с клиентом</span>
        )}
      </div>
    );
  }

  return (
    <>
      <dl className="deflist">
        <dt>Машина</dt>
        <dd className="ocar">
          {vehicle.plate && <Plate plate={vehicle.plate} />}
          <span className="muted">{carName(vehicle)}</span>
        </dd>
        <dt>Класс кузова</dt>
        <dd>
          {hasOrder ? (
            // ОДНА ДВЕРЬ НА СОСТОЯНИЕ. У заказа цены строк — застывший снимок (`Order.vehicleClass`),
            // и класс можно менять только вместе с пересчётом — иначе экран показывал бы новый класс,
            // а деньги остались бы от старого, никого не предупредив.
            <span className="row" style={{ gap: '.5rem', alignItems: 'baseline' }}>
              <span className="muted">{classLabelOf(vehicle.vehicleClass)}</span>
              <Link href={`/orders/${booking.order!.id}`} className="faint">
                класс меняется в заказе
              </Link>
            </span>
          ) : (
            <select
              aria-label="Класс кузова"
              value={vehicle.vehicleClass}
              disabled={busy}
              onChange={(e) => run(() => setVehicleClassAction(vehicle.id, e.target.value as VehicleClass))}
            >
              {VEHICLE_CLASSES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </dd>
      </dl>
      <div className="row" style={{ marginTop: '.2rem' }}>
        <button
          className="btn small"
          type="button"
          disabled={busy}
          onClick={() => {
            setDraft({
              make: vehicle.make,
              model: vehicle.model ?? '',
              plate: vehicle.plate ?? '',
              vehicleClass: vehicle.vehicleClass,
            });
            setMode('edit');
          }}
        >
          Изменить
        </button>
        {/* ЗАМЕНА машины исчезает вместе с открытием заказа, и API отвечает тем же отказом. У заказа
            своя `vehicleId` и снимок класса, по которому посчитаны строки: подменив машину здесь, мы
            получили бы календарь про один автомобиль и заказ с документами — про другой. «Изменить»
            остаётся: правка идёт по той же строке, которую читает заказ, поэтому расходиться нечему. */}
        {!hasOrder && (
          <button className="btn small" type="button" disabled={busy} onClick={() => openAttach(EMPTY)}>
            Другая машина
          </button>
        )}
      </div>
    </>
  );
}
