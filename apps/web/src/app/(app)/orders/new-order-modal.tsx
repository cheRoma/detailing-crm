'use client';

import { useState, useTransition } from 'react';
import { ClientVehicleFields, useClientVehicle } from '@/app/client-vehicle';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { bundleMissingClass, bundleTotal, type Bundle } from '@/lib/bundle-types';
import { money, orderTotal } from '@/lib/format';
import type { MasterRef, ServiceRef } from '@/lib/references';
import { priceForService, VEHICLE_CLASSES } from '@/lib/service-types';
import { createOrderAction } from './new-order-actions';
import { ServiceCombobox } from './service-combobox';
import { callAction } from '@/lib/call-action';
import { IntakeAdminPicker } from '../admin-picker';
import type { AdminShift } from '@/lib/admin-shifts';

interface ItemRow {
  serviceId: string;
  qty: number;
  /** Raw text typed for an OPEN-price service (`ServiceRef.openPrice`) — ignored for a fixed one, whose
      price is always read off the class matrix. Kept as a string (like the booking sheet's
      `openPriceAmounts`) so an empty box reads as «not typed yet», not as `0`. */
  amount: string;
}

export function NewOrderModal({
  services,
  masters,
  bundles,
  shift,
}: {
  services: ServiceRef[];
  masters: MasterRef[];
  bundles: Bundle[];
  shift: AdminShift;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn primary" type="button" onClick={() => setOpen(true)}>
        ＋ Новый заказ
      </button>
      {open && <Sheet services={services} masters={masters} bundles={bundles} shift={shift} onClose={() => setOpen(false)} />}
    </>
  );
}

function Sheet({
  services,
  masters,
  bundles,
  shift,
  onClose,
}: {
  services: ServiceRef[];
  masters: MasterRef[];
  bundles: Bundle[];
  shift: AdminShift;
  onClose: () => void;
}) {
  // Who the car belongs to and which car it is — the same block the booking sheet draws, from the same
  // source. It also answers what prices the work: a wash costs one thing on a Polo and another on an SUV.
  const cv = useClientVehicle();

  const [items, setItems] = useState<ItemRow[]>([]);
  const [pickedBundles, setPickedBundles] = useState<string[]>([]);
  const [masterId, setMasterId] = useState('');
  const [intakeChoice, setIntakeChoice] = useState<string>();

  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // An OPEN-price service (`ServiceRef.openPrice`) has no class matrix at all — its "price" is whatever
  // the admin typed into `it.amount`, same as the booking sheet. A fixed service still reads off
  // `ServicePrice` by the car's size class. Both return `null` for "not priced yet", which is what
  // `itemsReady` below gates submit on — so a blank open-price box blocks «Создать заказ» exactly like
  // a missing class price does, not silently as `0`.
  const priceFor = (it: ItemRow): string | null =>
    priceForService(services.find((s) => s.id === it.serviceId), cv.vehicleClass ?? null, it.amount);

  const pricedItems = items.map((it) => ({ ...it, price: priceFor(it) }));
  // A picked bundle prices the same way an item does — by size class — just summed from its
  // components (`bundleTotal`) instead of read off one `ServicePrice`. Folded into the same total so
  // the footer never understates what the API is about to charge.
  const pickedBundleObjs = bundles.filter((b) => pickedBundles.includes(b.id));
  // `bundleTotal` sums a missing component price as 0 — right for the /bundles catalogue (an admin
  // fixing a hole), wrong here: summing it into a client's total would understate what they owe, and
  // the API rejects the order outright (400) the moment the class is missing on a real component. So a
  // bundle missing its class contributes NOTHING to the preview total — its row shows the warning
  // instead of a number, and it blocks submit below rather than silently discounting the car.
  const bundleMissing = (b: Bundle) => !cv.vehicleClass || bundleMissingClass(b, cv.vehicleClass);
  const bundleItems = cv.vehicleClass
    ? pickedBundleObjs.filter((b) => !bundleMissing(b)).map((b) => ({ price: String(bundleTotal(b, cv.vehicleClass!)), qty: 1 }))
    : [];
  const total = orderTotal({
    discountAmount: '0',
    items: [
      ...pricedItems.filter((i) => i.price).map((i) => ({ price: i.price as string, qty: i.qty })),
      ...bundleItems,
    ],
  });

  const itemsReady = pricedItems.every((i) => i.price !== null);
  const bundlesReady = pickedBundleObjs.every((b) => !bundleMissing(b));
  const hasSomething = items.length > 0 || pickedBundles.length > 0;
  const canSubmit = cv.ready && hasSomething && itemsReady && bundlesReady && !pending;

  const submit = () => {
    setError(null);
    const who = cv.toInput();
    // Машина здесь ЕСТЬ по построению: форма заказа не знает режима «пока неизвестна»
    // (`allowNoVehicle` не передан), а `cv.ready` не пускает сюда без выбранной или заведённой машины.
    // Проверка — не защита от пользователя, а доказательство типу: заказ без машины невозможен.
    if (!who.vehicle) return;
    const payload = {
      ...who,
      vehicle: who.vehicle,
      // A fixed service sends NO price — the API resolves it from the class matrix and 400s a sent one.
      // An open-price service MUST send its typed amount — `canSubmit`/`itemsReady` above already
      // block this button while any open line's box is blank, so `Number(...)` here always has a real
      // string behind it, never the empty-string-becomes-0 trap.
      items: items.map((i) => {
        const svc = services.find((s) => s.id === i.serviceId);
        return svc?.openPrice
          ? { serviceId: i.serviceId, qty: i.qty, price: Number(i.amount) }
          : { serviceId: i.serviceId, qty: i.qty };
      }),
      ...(pickedBundles.length > 0 ? { bundles: pickedBundles.map((bundleId) => ({ bundleId })) } : {}),
      ...(masterId ? { masterId } : {}),
      responsibleAdminId: intakeChoice,
    };
    startTransition(async () => {
      const res = await callAction(() => createOrderAction(payload));
      if (res?.error) setError(res.error); // success redirects and never returns here
    });
  };

  const activeServices = services.filter((s) => s.active);
  const availableBundles = bundles.filter((b) => !pickedBundles.includes(b.id));

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>Новый заказ</h2>
          <button className="btn small" type="button" onClick={onClose}>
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

          <ClientVehicleFields cv={cv} idPrefix="nc" />
          <IntakeAdminPicker shift={shift} today={shift.day} choice={intakeChoice} onPick={setIntakeChoice} disabled={pending} />

          {/* Items */}
          <h3 className="sheet-s">Работы</h3>
          {!hasSomething && <p className="faint">Добавьте хотя бы одну услугу{bundles.length > 0 && ' или комплекс'}.</p>}
          {items.map((it, idx) => {
            const svc = services.find((s) => s.id === it.serviceId);
            const price = priceFor(it);
            return (
              // `center`, not the row's default `flex-end`. Bottom-alignment is right when the children
              // are label+field blocks — the labels sit above and the fields line up. This row has no
              // labels at all: it is a field, a number, a price and a «−», four boxes of four different
              // heights, and aligning their BOTTOMS put their CONTENTS on four different lines. It read
              // as a broken fence, because that is what it was.
              <div className="row" key={idx} style={{ alignItems: 'center' }}>
                <div style={{ flex: 1 }}>
                  <ServiceCombobox
                    services={activeServices}
                    value={it.serviceId}
                    onChange={(id) =>
                      // `amount` resets on a service swap — a typed «от осмотра» number for one open
                      // service is not a price for a different one, open or fixed.
                      setItems(items.map((x, i) => (i === idx ? { ...x, serviceId: id, amount: '' } : x)))
                    }
                  />
                </div>
                <div style={{ flex: '0 1 5rem' }}>
                  <input
                    type="number"
                    min={1}
                    value={it.qty}
                    onChange={(e) =>
                      setItems(items.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)))
                    }
                    aria-label="Количество"
                  />
                </div>
                {svc?.openPrice ? (
                  // Open-price service: no class matrix to read from — the admin types the amount right
                  // here, same box as the booking sheet's `ServicePicker`. REQUIRED at order (unlike the
                  // booking sheet, where an untyped box means «цена по осмотру» and is legal): `canSubmit`
                  // stays disabled while this is blank, and the danger text says so plainly rather than
                  // just leaving the button greyed out with no explanation.
                  <div style={{ flex: '0 1 9rem' }}>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      className="nospin"
                      aria-label={`Сумма за «${svc.name}», ₽`}
                      placeholder={svc.priceFrom ? `от ${money(svc.priceFrom)}` : 'сумма, ₽'}
                      value={it.amount}
                      onChange={(e) =>
                        setItems(items.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                      }
                    />
                    {!it.amount.trim() && <div className="danger-text">укажите сумму</div>}
                  </div>
                ) : (
                  <div className="fixed tnum" style={{ minWidth: '5rem', textAlign: 'right' }}>
                    {price ? money(price) : <span className="danger-text">нет цены для класса</span>}
                  </div>
                )}
                {/* Neutral, not danger. Removing an unsaved service row has no durable consequence —
                    the order does not exist yet. Red is for the irreversible; here it only cried wolf. */}
                <button
                  type="button"
                  className="btn small fixed"
                  aria-label="Убрать услугу"
                  onClick={() => setItems(items.filter((_, i) => i !== idx))}
                >
                  −
                </button>
              </div>
            );
          })}
          <div className="row" style={{ marginTop: '.6rem' }}>
            <button
              type="button"
              className="btn small fixed"
              disabled={activeServices.length === 0}
              onClick={() => setItems([...items, { serviceId: activeServices[0]?.id ?? '', qty: 1, amount: '' }])}
            >
              ＋ Услуга
            </button>
          </div>

          {/* Bundles — a комплекс is picked as a whole, not built row by row like a service; the API
              expands it into its component items itself, so the modal only ever sends an id. */}
          {bundles.length > 0 && <h3 className="sheet-s">Комплекс (необязательно)</h3>}
          {pickedBundleObjs.map((b) => {
            const missing = bundleMissing(b);
            const price = !missing && cv.vehicleClass ? bundleTotal(b, cv.vehicleClass) : null;
            return (
              <div className="row" key={b.id} style={{ alignItems: 'center' }}>
                <div style={{ flex: 1 }}>{b.name}</div>
                <div className="fixed tnum" style={{ minWidth: '5rem', textAlign: 'right' }}>
                  {price !== null ? (
                    money(String(price))
                  ) : (
                    <span className="danger-text">
                      нет цены для класса{cv.vehicleClass ? ` «${VEHICLE_CLASSES.find((c) => c.key === cv.vehicleClass)?.label}»` : ''}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn small fixed"
                  aria-label="Убрать комплекс"
                  onClick={() => setPickedBundles(pickedBundles.filter((id) => id !== b.id))}
                >
                  −
                </button>
              </div>
            );
          })}
          {availableBundles.length > 0 && (
            <div className="row" style={{ marginTop: '.6rem' }}>
              <select
                aria-label="Добавить комплекс"
                value=""
                onChange={(e) => {
                  if (e.target.value) setPickedBundles([...pickedBundles, e.target.value]);
                }}
              >
                <option value="">＋ Комплекс…</option>
                {availableBundles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Master */}
          <h3 className="sheet-s">Мастер (необязательно)</h3>
          <select value={masterId} onChange={(e) => setMasterId(e.target.value)} aria-label="Мастер">
            <option value="">— не назначать —</option>
            {masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div className="sheet-f">
          <div className="tnum">
            Итого <b>{money(total)}</b>
          </div>
          <button className="btn primary fixed" type="button" disabled={!canSubmit} onClick={submit}>
            {pending ? 'Создаём…' : 'Создать заказ'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
