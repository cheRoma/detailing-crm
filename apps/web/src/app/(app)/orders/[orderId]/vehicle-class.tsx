'use client';

import { useState, useTransition } from 'react';
import { fromCents, money, percentDiscountCents, toCents } from '@/lib/format';
import type { VehicleClass } from '@/lib/references';
import { VEHICLE_CLASSES } from '@/lib/service-types';
import { changeVehicleClassAction, previewVehicleClassAction, type RepriceResult } from './actions';
import { callAction } from '@/lib/call-action';

const labelOf = (c: VehicleClass): string => VEHICLE_CLASSES.find((v) => v.key === c)?.label ?? c;

type Preview = (RepriceResult & { blocked: string | null }) | null;

/**
 * Смена класса кузова НА ЗАКАЗЕ — единственное место, где это можно сделать. У заказа цены строк
 * застыли снимком (`Order.vehicleClass`), поэтому класс правится только вместе с пересчётом, а
 * пересчёт сперва ПОКАЗЫВАЕТСЯ и только потом, отдельным нажатием, применяется — деньги не должны
 * меняться по нажатию на селект. Превью и применение зовут один и тот же хелпер на бэкенде
 * (`computeReprice`), поэтому то, что видно здесь, и то, что применится, не могут разойтись.
 *
 * `blockedByStatus` — то, что экран знает заранее, из уже загруженной карточки заказа (выдан заказ,
 * есть ли деньги), и поэтому решает ДО открытия панели, показывать кнопку или причину. Заказ в
 * отправленном счёте экран заранее не знает (состояние счёта в карточку не приходит) — эта причина
 * всплывает позже, из ответа превью, и тогда прячет уже открытую панель, а не саму кнопку. Тот же
 * выбор объяснён в комментарии над `repricePreview` на бэкенде.
 */
export function VehicleClassEditor({
  orderId,
  vehicleClass,
  blockedByStatus,
  discountAmount,
  discountPct,
}: {
  orderId: string;
  /** Снимок заказа — то, ПО ЧЕМУ он посчитан сейчас (см. `lib/orders.ts`). */
  vehicleClass: VehicleClass;
  blockedByStatus: string | null;
  /** Скидка заказа — превью названо суммой строк, не итоговой суммой к оплате, если её не учесть. */
  discountAmount: string;
  discountPct?: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<VehicleClass>(vehicleClass);
  const [preview, setPreview] = useState<Preview>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsReason, setNeedsReason] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const load = (cls: VehicleClass) => {
    setError(null);
    setNeedsReason(false);
    setReason('');
    setPreview(null);
    startTransition(async () => {
      const res = await callAction(() => previewVehicleClassAction(orderId, cls));
      if ('error' in res) setError(res.error);
      else setPreview(res);
    });
  };

  const openEditor = () => {
    setOpen(true);
    setTarget(vehicleClass);
    load(vehicleClass);
  };

  const confirm = () => {
    setError(null);
    startTransition(async () => {
      const res = await callAction(() => changeVehicleClassAction(orderId, target, needsReason ? reason.trim() || undefined : undefined));
      if ('error' in res) {
        setError(res.error);
        if ('code' in res && res.code === 'ORDERS_DISCOUNT_REASON_REQUIRED') setNeedsReason(true);
      }
      else setOpen(false); // revalidatePath (в actions.ts) уже обновил карточку новым снимком
    });
  };

  if (!open) {
    return (
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="muted">{labelOf(vehicleClass)}</span>
        {blockedByStatus ? (
          <span className="faint">{blockedByStatus}</span>
        ) : (
          <button type="button" className="btn small fixed" onClick={openEditor}>
            Изменить класс
          </button>
        )}
      </div>
    );
  }

  // Заказ в отправленном счёте — узнали только теперь, из превью. Панель уже открыта, поэтому
  // прячем «было → станет» и объясняем словами, а не 400-м на нажатии «Подтвердить».
  const invoiceBlocked = preview?.blocked ?? null;
  const canConfirm = !pending && !!preview && !invoiceBlocked && preview.missing.length === 0;

  return (
    <div>
      {error && (
        <div className="banner err" role="alert" style={{ margin: '0 0 .6rem' }}>
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      <select
        aria-label="Новый класс кузова"
        value={target}
        disabled={pending}
        onChange={(e) => {
          const cls = e.target.value as VehicleClass;
          setTarget(cls);
          load(cls);
        }}
      >
        {VEHICLE_CLASSES.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>

      {invoiceBlocked && (
        <p className="faint" style={{ marginTop: '.5rem' }}>
          {invoiceBlocked}
        </p>
      )}

      {preview && !invoiceBlocked && preview.missing.length > 0 && (
        <p className="faint" style={{ marginTop: '.5rem' }}>
          Нет цены для класса «{labelOf(target)}» у услуг: {preview.missing.join(', ')}. Заполните её в «Услугах».
        </p>
      )}

      {preview && !invoiceBlocked && preview.missing.length === 0 && (() => {
        // `itemsTotal`/`newItemsTotal` are sums of LINES, before the order's discount — labelled
        // «По услугам», not «Итого», so the panel never claims a line-sum is what will be charged.
        // A discounted order gets its own «К оплате» row (newItemsTotal − discount); a discount-free
        // order does not, because a second row with the identical number reads as a mistake, not as
        // confirmation.
        const discount = discountPct == null ? toCents(discountAmount) : percentDiscountCents(preview.newItemsTotal, discountPct);
        const hasDiscount = discount > 0n;
        const payable = fromCents(toCents(preview.newItemsTotal) - discount);
        return (
          <div className="receipt reprice" style={{ marginTop: '.5rem' }}>
            {preview.lines.map((l) => (
              <div className="reprice-line" key={l.itemId}>
                <span>{l.serviceName}</span>
                <span className="tnum">
                  {l.openPrice ? (
                    <span className="muted">без изменений — цена по осмотру</span>
                  ) : l.price === l.newPrice ? (
                    money(l.newPrice)
                  ) : (
                    `${money(l.price)} → ${money(l.newPrice)}`
                  )}
                </span>
              </div>
            ))}
            <div className={hasDiscount ? 'reprice-line' : 'reprice-line total'}>
              <span>По услугам</span>
              <span className="tnum">
                {preview.itemsTotal === preview.newItemsTotal
                  ? money(preview.newItemsTotal)
                  : `было ${money(preview.itemsTotal)} → станет ${money(preview.newItemsTotal)}`}
              </span>
            </div>
            {hasDiscount && (
              <>
                <div className="reprice-line">
                  <span>Скидка</span>
                  <span className="tnum">− {money(fromCents(discount))}</span>
                </div>
                <div className="reprice-line total">
                  <span>К оплате</span>
                  <span className="tnum">{money(payable)}</span>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {needsReason && <label>Причина скидки
        <input value={reason} maxLength={500} disabled={pending} onChange={(e) => setReason(e.target.value)} />
      </label>}
      <div className="row" style={{ marginTop: '.7rem' }}>
        <button type="button" className="btn primary small fixed" disabled={!canConfirm} onClick={confirm}>
          {pending ? 'Сохраняем…' : 'Подтвердить'}
        </button>
        <button type="button" className="btn small fixed" disabled={pending} onClick={() => setOpen(false)}>
          Отмена
        </button>
      </div>
    </div>
  );
}
