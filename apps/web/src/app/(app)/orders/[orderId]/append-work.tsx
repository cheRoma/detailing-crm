'use client';

import { useRef, useState, useTransition } from 'react';
import { AttemptKeys } from '@/lib/attempt-key';
import { bundleMissingClass, bundleTotal, type Bundle } from '@/lib/bundle-types';
import { money } from '@/lib/format';
import type { MasterRef, ServiceRef, VehicleClass } from '@/lib/references';
import { priceForService } from '@/lib/service-types';
import { ServiceCombobox } from '../service-combobox';
import { appendComplex, appendItems } from './actions';

interface Row {
  serviceId: string;
  qty: number;
  /** Сумма, названная человеком для услуги с открытой ценой. Пусто ⇒ «ещё не назвали», а не ноль. */
  amount: string;
  /** Кто делает ЭТУ работу. Пусто ⇒ мастер заказа: строку назначает сервер, как и без выбора. */
  masterId: string;
}

const EMPTY: Row = { serviceId: '', qty: 1, amount: '', masterId: '' };


export function AppendWork({
  orderId,
  vehicleClass,
  services,
  bundles,
  masters,
  orderMaster,
  block,
}: {
  orderId: string;
  vehicleClass: VehicleClass;
  services: ServiceRef[];
  bundles: Bundle[];
  masters: MasterRef[];
  orderMaster: { id: string; name: string } | null;
  block: 'DELIVERED' | null;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([EMPTY]);
  const [bundleId, setBundleId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<'items' | 'bundle' | null>(null);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  /**
   * КЛЮЧ ПОПЫТКИ. Живёт, пока человек повторяет ТО ЖЕ САМОЕ: та же кнопка, те же строки. Сервер по
   * нему узнаёт повтор и отвечает, не дописывая второй раз. Поменял строки — это уже другая просьба и
   * другой ключ. Сбрасывается ТОЛЬКО после успеха: тогда следующая отправка тех же строк — намеренное
   * «ещё одну полировку», и она обязана дописаться.
   *
   * После отказа ключ НЕ сбрасывается, и это безопасно в обе стороны: отказ ничего не записал — повтор
   * выполнится как новый; а если «отказ» пришёл от прокси (504), когда API уже всё записал, — повтор
   * получит ответ вместо второй копии работ.
   *
   * У КАЖДОЙ КНОПКИ СВОЯ ЯЧЕЙКА. С одной общей нажатие «Добавить комплекс» между оборвавшейся
   * отправкой работ и её повтором затирало ключ работ, и повтор уходил с новым ключом — то есть
   * дописывал второй раз (Codex P2 на #149). Успех одной кнопки не трогает незавершённую попытку другой.
   */
  const attempts = useRef(new AttemptKeys<'items' | 'bundle'>()).current;

  // Причину называет СЕРВЕР (`appendBlock`), экран её печатает. Кнопки при этом нет вовсе: предлагать
  // действие, которое обязательно получит отказ, — то же самое, что соврать кнопкой.
  if (block === 'DELIVERED') {
    return (
      <p className="faint" style={{ marginTop: '.8rem' }}>
        Машина выдана — работы больше не добавляются. Нужно ещё — откройте новый заказ.
      </p>
    );
  }

  const activeServices = services.filter((s) => s.active);
  const activeBundles = bundles.filter((b) => b.active);
  const filled = rows.filter((r) => r.serviceId);
  const bundle = activeBundles.find((b) => b.id === bundleId) ?? null;
  const bundleBroken = bundle ? bundleMissingClass(bundle, vehicleClass) : false;
  const priceOf = (r: Row) => priceForService(activeServices.find((s) => s.id === r.serviceId), vehicleClass, r.amount);
  // Цена должна быть НАЗВАНА и положительна. `min={0}` на поле не спасает: ноль и минус проходят
  // валидацию браузера, а сервер отвергает суммы меньше копейки — админ узнавал бы это после отправки.
  const priced = filled.every((r) => {
    const price = priceOf(r);
    return price !== null && Number(price) > 0;
  });

  /**
   * ОДНА КНОПКА — ОДИН ЗАПРОС, и это не про удобство. Отправляй услуги и комплекс вместе, вторым
   * вызовом, — и провал второго оставил бы заказ выросшим ровно наполовину, пока экран говорит «не
   * получилось». Деньги не терпят «частично применилось»: у комплекса своя кнопка, каждая отправка
   * атомарна на сервере.
   */
  const send = (what: 'items' | 'bundle') =>
    startTransition(async () => {
      setError(null);
      const discountReason = reasonFor === what ? reason.trim() || undefined : undefined;
      const refused = (failure: { error: string; code?: string }) => {
        if (failure.code === 'ORDERS_DISCOUNT_REASON_REQUIRED') {
          if (reasonFor !== what) setReason('');
          setReasonFor(what);
        }
        setError(failure.error);
      };
      try {
        if (what === 'items') {
          const items = filled.map((r) => {
            const svc = activeServices.find((s) => s.id === r.serviceId);
            return {
              serviceId: r.serviceId,
              qty: r.qty,
              // Сумму шлём ТОЛЬКО для услуги с открытой ценой: на обычной сервер её отвергает.
              ...(svc?.openPrice ? { price: Number(r.amount) } : {}),
              ...(r.masterId ? { masterId: r.masterId } : {}),
            };
          });
          const failed = await appendItems(orderId, items, attempts.keyFor('items', items), discountReason);
          // Набранное СОХРАНЯЕТСЯ при отказе: «машину только что выдали» — повод прочитать сообщение, а
          // не набирать три услуги заново.
          if (failed) return refused(failed);
          attempts.succeeded('items');
          setRows([EMPTY]);
        } else if (bundle) {
          const failed = await appendComplex(orderId, bundle.id, attempts.keyFor('bundle', bundle.id), discountReason);
          if (failed) return refused(failed);
          attempts.succeeded('bundle');
          setBundleId('');
        }
        if (reasonFor === what) { setReasonFor(null); setReason(''); }
      } catch {
        // СЮДА ПОПАДАЕТ ТОЛЬКО ОБРЫВ: запрос мог дойти и примениться, а ответ — пропасть. Путь
        // аддитивный, но повтор той же попытки идёт с тем же ключом (`attempt`), и сервер его узнаёт:
        // дошло — ответит, не дописывая; не дошло — допишет один раз. Поэтому честный совет теперь
        // «нажмите ещё раз», с одной оговоркой: не меняя строк, иначе это новая просьба и новый ключ.
        const button = what === 'items' ? '«Добавить»' : '«Добавить комплекс»';
        setError(`Связь оборвалась. Нажмите ${button} ещё раз, не меняя строк: если работы уже записались, второй раз они не добавятся.`);
      }
    });

  if (!open) {
    return (
      <button type="button" className="btn small" style={{ marginTop: '.8rem' }} onClick={() => setOpen(true)}>
        ＋ Добавить работы
      </button>
    );
  }

  return (
    <div style={{ marginTop: '.8rem', borderTop: '1px solid var(--border)', paddingTop: '.8rem' }}>
      {rows.map((r, idx) => {
        const svc = activeServices.find((s) => s.id === r.serviceId);
        const price = priceOf(r);
        return (
          <div className="row" key={idx} style={{ alignItems: 'center' }}>
            {/* Услуга — главное поле строки, и база у неё своя: с `flex: 1` (база 0) её сжимали соседи с
                базой 8rem, и на поле поиска оставался огрызок. */}
            <div style={{ flex: '1 1 14rem' }}>
              <ServiceCombobox
                services={activeServices}
                value={r.serviceId}
                onChange={(id) =>
                  // Сумма сбрасывается при смене услуги: названная цена одной работы не цена другой.
                  setRows(rows.map((x, i) => (i === idx ? { ...x, serviceId: id, amount: '' } : x)))
                }
              />
            </div>
            <div style={{ flex: '0 1 5rem' }}>
              <input
                type="number"
                min={1}
                value={r.qty}
                aria-label="Количество"
                onChange={(e) =>
                  setRows(rows.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)))
                }
              />
            </div>
            {svc?.openPrice ? (
              <div style={{ flex: '0 1 9rem' }}>
                <input
                  type="number"
                  min={1}
                  step={100}
                  value={r.amount}
                  // «Сумма работы», а не просто «Сумма»: на карточке заказа есть ещё поле приёма
                  // оплаты с тем же именем, и тест на них спотыкался — как споткнётся человек,
                  // читающий страницу с экранного диктора.
                  aria-label="Сумма работы"
                  placeholder={svc.priceFrom ? `от ${svc.priceFrom}` : 'сумма'}
                  onChange={(e) => setRows(rows.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))}
                />
              </div>
            ) : (
              // `aria-label` здесь не для красоты: это единственное место, где видна цена по классу
              // ЗАКАЗА, и тест обязан читать её по имени, а не по месту в разметке.
              <div className="tnum" aria-label="Цена строки" style={{ flex: '0 1 7rem', textAlign: 'right' }}>
                {r.serviceId && !price ? <span className="danger-text">нет цены</span> : price ? money(price) : ''}
              </div>
            )}
            {masters.length > 0 && (
              <div style={{ flex: '0 1 13rem' }}>
                <select
                  value={r.masterId}
                  aria-label="Мастер работы"
                  onChange={(e) => setRows(rows.map((x, i) => (i === idx ? { ...x, masterId: e.target.value } : x)))}
                >
                  <option value="">{orderMaster ? `${orderMaster.name} (мастер заказа)` : 'Мастер заказа'}</option>
                  {masters.filter((m) => m.id !== orderMaster?.id).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              className="btn small ghost fixed"
              aria-label="Убрать строку"
              onClick={() => setRows(rows.length === 1 ? [EMPTY] : rows.filter((_, i) => i !== idx))}
            >
              ✕
            </button>
          </div>
        );
      })}

      <button type="button" className="btn small ghost" onClick={() => setRows([...rows, EMPTY])}>
        ＋ ещё строку
      </button>

      {activeBundles.length > 0 && <div className="row" style={{ alignItems: 'flex-end', marginTop: '.6rem' }}>
        <div style={{ flex: 1 }}>
          <label htmlFor="append-bundle">Комплекс</label>
          <select id="append-bundle" value={bundleId} onChange={(e) => setBundleId(e.target.value)}>
            <option value="">— не добавлять —</option>
            {activeBundles.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div className="tnum" style={{ flex: '0 1 7rem', textAlign: 'right' }}>
          {bundle && !bundleBroken ? money(String(bundleTotal(bundle, vehicleClass))) : ''}
        </div>
        <button
          type="button"
          className="btn small"
          disabled={!bundle || bundleBroken || pending}
          onClick={() => send('bundle')}
        >
          Добавить комплекс
        </button>
      </div>}
      {bundleBroken && <p className="danger-text">В комплексе есть услуга без цены для класса этой машины.</p>}

      {error && <div className="banner err" role="alert">{error}</div>}
      {reasonFor && (
        <label>Причина скидки
          <input type="text" value={reason} maxLength={500} disabled={pending} onChange={(e) => setReason(e.target.value)} />
          <span className="faint">После ввода нажмите {reasonFor === 'items' ? '«Добавить»' : '«Добавить комплекс»'}.</span>
        </label>
      )}

      <div className="row" style={{ marginTop: '.8rem' }}>
        <button
          type="button"
          className="btn primary"
          disabled={filled.length === 0 || !priced || pending}
          onClick={() => send('items')}
        >
          {pending ? 'Добавляем…' : 'Добавить'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)} disabled={pending}>
          Закрыть
        </button>
      </div>
    </div>
  );
}
