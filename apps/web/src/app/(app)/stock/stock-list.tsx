'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { isLow, packHint, qty, stockLine } from '@/lib/stock-format';
import type { Material } from '@/lib/stock';
import type { IntakeSupplier } from '@/lib/supplier-format';
import {
  adjustAction,
  attachBarcodeAction,
  createMaterialAction,
  findByBarcodeAction,
  intakeAction,
  setMinQtyAction,
} from './actions';
import { Scanner } from './scanner';
import { SupplierSearch, useSupplierSearch, withFound } from './supplier-search';
import { callAction } from '@/lib/call-action';

/**
 * The shelf.
 *
 * Every quantity on this screen is shown in BOTH languages — «3,75 л · 5 бутылок» — and that is the
 * whole reason the feature exists. The polisher spends litres; the man counting the shelf counts
 * bottles. Show one, and the other person is quietly wrong.
 *
 * Nothing here divides money. Intake sends packs and a pack price; the API turns them into litres and
 * roubles-per-litre, in Decimal, once. A browser that rounded «1 000 ₽ ÷ 0,75 л» would have bent the
 * moving average before the request even left.
 */

const MONEY = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 });

export function StockList({
  materials,
  suppliers,
  suppliersCapped,
}: {
  materials: Material[];
  /** Первая сотня по имени плюс поставщики по умолчанию у материалов, если они за её краем. */
  suppliers: IntakeSupplier[];
  /** Список упёрся в предел API: кого-то в нём нет, и лист обязан сказать это и дать поиск. */
  suppliersCapped: boolean;
}) {
  const [adding, setAdding] = useState<{ barcode?: string } | null>(null);
  const [acting, setActing] = useState<{ material: Material; kind: 'intake' | 'adjust' } | null>(null);
  // Two reasons to open the camera: to ask «что это?», or to say «вот это — она». The second exists
  // because a shelf that predates barcodes is the normal case: eight materials already on file, not one
  // of them ever scanned.
  const [scanning, setScanning] = useState<{ attachTo?: Material } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startScan] = useTransition();

  const low = materials.filter((m) => m.active && isLow(m.stockQty, m.minQty));

  /**
   * A scan RECOGNISES; it never describes. There is no product database behind the number, so:
   *   known code   → straight to the bottle, ready to receive stock;
   *   unknown code → the create form, with the code already in it — type this one in once, and every
   *                  bottle of that kind afterwards is a beep.
   */
  const onCode = (code: string) =>
    startScan(async () => {
      const attachTo = scanning?.attachTo;
      setScanning(null);
      setError(null);

      if (attachTo) {
        const res = await callAction(() => attachBarcodeAction(attachTo.id, code));
        if (res) setError(res.error);
        return;
      }

      const res = await callAction(() => findByBarcodeAction(code));
      if ('error' in res) return setError(res.error);

      // The code belongs to something ARCHIVED — a material this screen deliberately does not show. Say
      // so plainly. The alternatives are both traps: opening an intake for a bottle that is not on the
      // shelf, or reporting «неизвестный код» and inviting a duplicate the unique index will then refuse.
      if (res.material && !res.material.active) {
        return setError(
          `Код ${code} — это «${res.material.name}», а она в архиве. Верните её из архива или снимите с неё код.`,
        );
      }

      if (res.material) setActing({ material: res.material, kind: 'intake' });
      else setAdding({ barcode: code });
    });

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {/* The one thing the owner must not have to hunt for: what is about to run out. */}
      {low.length > 0 && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Заканчивается: {low.map((m) => m.name).join(', ')}.</b>
            Ниже порога, который вы сами задали. Оприходуйте закупку, иначе списание уведёт остаток в минус.
          </span>
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: '.8rem' }}>
        {/* The scan is the primary action here — it is what turns forty rows into forty beeps — and
            «＋ Позиция» stays for everything a phone cannot help with: microfibre sold loose, decanted
            chemistry, a code worn off the bottle. */}
        <button type="button" className="btn primary fixed" onClick={() => setScanning({})}>
          Сканировать
        </button>
        <button type="button" className="btn fixed" onClick={() => setAdding({})}>
          ＋ Позиция
        </button>
      </div>

      <section className="card">
        <div className="card-b">
          {materials.length === 0 ? (
            <div className="empty">
              <p className="muted">Склад пуст. Пройдитесь по полкам и заведите, что на них стоит.</p>
            </div>
          ) : (
            // `wide`: five columns and two buttons do not fit a phone — and the phone is exactly
            // where this screen gets used, standing at the shelf. Below 44em it becomes one card
            // per material, each cell labelled by its `data-l`.
            <table className="wide">
              <thead>
                <tr>
                  <th>Материал</th>
                  <th>Остаток</th>
                  <th className="right">Порог</th>
                  <th className="right">Закупка</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {materials.map((m) => (
                  <MaterialRow
                    key={m.id}
                    material={m}
                    onAct={(kind) => setActing({ material: m, kind })}
                    onAttachCode={() => setScanning({ attachTo: m })}
                    onError={setError}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {scanning && <Scanner onCode={onCode} onClose={() => setScanning(null)} />}
      {adding && <NewMaterialSheet barcode={adding.barcode} onClose={() => setAdding(null)} />}
      {acting?.kind === 'intake' && (
        <IntakeSheet
          material={acting.material}
          suppliers={suppliers}
          suppliersCapped={suppliersCapped}
          onClose={() => setActing(null)}
        />
      )}
      {acting?.kind === 'adjust' && (
        <AdjustSheet material={acting.material} onClose={() => setActing(null)} />
      )}
    </>
  );
}

function MaterialRow({
  material,
  onAct,
  onAttachCode,
  onError,
}: {
  material: Material;
  onAct: (kind: 'intake' | 'adjust') => void;
  onAttachCode: () => void;
  onError: (e: string | null) => void;
}) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [min, setMin] = useState(material.minQty);
  const low = isLow(material.stockQty, material.minQty);

  return (
    <tr>
      <td>
        <div>{material.name}</div>
        {packHint(material) && <div className="faint">{packHint(material)}</div>}
        {/* A shelf that predates barcodes is the normal case, so attaching one is a first-class action —
            not something you have to go and edit the material to do. One scan, and this bottle is known
            for good. */}
        {material.barcode ? (
          <div className="faint hash">{material.barcode}</div>
        ) : (
          <button type="button" className="btn small" style={{ marginTop: '.2rem' }} onClick={onAttachCode}>
            Привязать код
          </button>
        )}
      </td>
      <td data-l="Остаток">
        <span className={low ? 'pill stale' : undefined}>{stockLine(material.stockQty, material)}</span>
      </td>
      <td className="num" data-l="Порог">
        {editing ? (
          <span className="row cellact">
            <input
              className="fixed"
              style={{ width: '5rem' }}
              type="number"
              min={0}
              step={0.001}
              value={min}
              aria-label={`Порог ${material.name}`}
              onChange={(e) => setMin(e.target.value)}
            />
            <button
              type="button"
              className="btn small fixed"
              disabled={pending}
              onClick={() => {
                start(async () => {
                  onError(null);
                  const res = await callAction(() => setMinQtyAction(material.id, Number(min)));
                  if (res) onError(res.error);
                });
                setEditing(false);
              }}
            >
              ОК
            </button>
          </span>
        ) : (
          <button type="button" className="btn small" onClick={() => setEditing(true)}>
            {Number(material.minQty) > 0 ? `${qty(material.minQty)} ${material.unit}` : 'не следить'}
          </button>
        )}
      </td>
      {/* The admin sees this because he is the one typing it off the invoice. Margin, which is a different
          question, stays owner-only inside the order card. */}
      <td className="num muted" data-l="Закупка">
        {Number(material.avgCost) > 0 ? `${MONEY.format(Number(material.avgCost))}/${material.unit}` : '—'}
      </td>
      <td className="right">
        <span className="row cellact">
          <button type="button" className="btn small primary fixed" onClick={() => onAct('intake')}>
            Пришло
          </button>
          <button type="button" className="btn small fixed" onClick={() => onAct('adjust')}>
            Поправить
          </button>
        </span>
      </td>
    </tr>
  );
}

function NewMaterialSheet({ barcode, onClose }: { barcode?: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('л');
  const [packed, setPacked] = useState(true);
  const [packUnit, setPackUnit] = useState('бутылка');
  const [packSize, setPackSize] = useState('1');
  const [minQty, setMinQty] = useState('0');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const ready = name.trim() !== '' && unit.trim() !== '' && (!packed || (packUnit.trim() !== '' && Number(packSize) > 0));

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await callAction(() => createMaterialAction({
        name: name.trim(),
        unit: unit.trim(),
        ...(packed ? { packSize: Number(packSize), packUnit: packUnit.trim() } : {}),
        ...(barcode ? { barcode } : {}),
        minQty: Number(minQty) || 0,
      }));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Новая позиция">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Новая позиция</h2>
          <button type="button" className="btn small" onClick={onClose}>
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

          {/* The honest sentence about what a barcode is and is not. The scan gave us a number; nobody
              anywhere can turn that number into a name, a volume or a price — there is no open product
              database in Russia. So this bottle gets typed in once, and never again. */}
          {barcode && (
            <div className="banner ok" role="status">
              <span aria-hidden>✓</span>
              <span>
                <b>Новая банка: код {barcode}.</b>
                Что в ней — по коду не узнать, такой базы товаров нет. Заведите её один раз, и дальше
                система будет узнавать её сама.
              </span>
            </div>
          )}

          <div className="sheet-s">
            <label>
              Название
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Полироль абразивная" />
            </label>
            <label>
              В чём расходуется
              <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="л">литры</option>
                <option value="мл">миллилитры</option>
                <option value="шт">штуки</option>
                <option value="кг">килограммы</option>
              </select>
            </label>
            <div className="faint">Так материал тратится на работу и так считается остаток.</div>
          </div>

          <div className="sheet-s">
            {/* The trap this whole feature exists to disarm: «5» meaning five bottles to the human and
                five litres to the system. If it comes in packs, say how big the pack is — once. */}
            <label className="row" style={{ gap: '.4rem', alignItems: 'center' }}>
              <input
                type="checkbox"
                className="fixed"
                checked={packed}
                onChange={(e) => setPacked(e.target.checked)}
              />
              <span>Приходит упаковками</span>
            </label>

            {packed ? (
              <>
                <div className="row">
                  <label className="fixed" style={{ flex: '1 1 8rem' }}>
                    Упаковка
                    <input value={packUnit} onChange={(e) => setPackUnit(e.target.value)} placeholder="бутылка" />
                  </label>
                  <label className="fixed" style={{ flex: '1 1 6rem' }}>
                    В ней {unit}
                    <input
                      type="number"
                      min={0.001}
                      step={0.001}
                      value={packSize}
                      onChange={(e) => setPackSize(e.target.value)}
                    />
                  </label>
                </div>
                <div className="faint">
                  1 {packUnit || 'упаковка'} = {qty(packSize || 0)} {unit}. Приход и пересчёт вы будете
                  вводить в упаковках — как на полке, а списываться будет в {unit}.
                </div>
              </>
            ) : (
              <div className="faint">Считается штучно, как есть — микрофибра, круги, салфетки.</div>
            )}
          </div>

          <div className="sheet-s">
            <label>
              Предупреждать, когда меньше ({unit})
              <input type="number" min={0} step={0.001} value={minQty} onChange={(e) => setMinQty(e.target.value)} />
            </label>
            <div className="faint">0 — не предупреждать. Уведомления приходят, если подключён Telegram.</div>
          </div>
        </div>

        <div className="sheet-f">
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Заводим…' : 'Завести'}
          </button>
        </div>
      </div>
    </div>
  );
}

function IntakeSheet({
  material,
  suppliers,
  suppliersCapped,
  onClose,
}: {
  material: Material;
  suppliers: IntakeSupplier[];
  suppliersCapped: boolean;
  onClose: () => void;
}) {
  const packed = Boolean(material.packSize && material.packUnit);
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  /**
   * Поставщик по умолчанию у материала — не подсказка, а то, что API сделает САМ: приход без
   * `supplierId` он записывает на `defaultSupplierId`. Поэтому лист стартует с него и не предлагает
   * «не указан» — такой выбор экран показал бы, а сервер молча переписал бы.
   */
  const defaultSupplierId = material.defaultSupplierId;
  const [supplierId, setSupplierId] = useState(defaultSupplierId ?? '');
  const [legalEntityId, setLegalEntityId] = useState('');
  // Найденные поиском — те, кто за краем первой сотни. Добавляются к списку, а не заменяют его.
  const finder = useSupplierSearch((s) => {
    setSupplierId(s.id);
    setLegalEntityId('');
  });
  const known = withFound(suppliers, finder.found);
  // Отключённого поставщика в приходе не выбирают — кроме того, на которого API всё равно запишет, и
  // того, что уже выбран: выбранное ОБЯЗАНО быть видно среди вариантов.
  const offered = known.filter((s) => s.active || s.id === defaultSupplierId || s.id === supplierId);
  const supplier = known.find((s) => s.id === supplierId);
  /**
   * Выбран id, которого нет среди вариантов, — ровно та ошибка, ради которой добирается поставщик по
   * умолчанию. Если она всё-таки случится (поставщика удалили из-под открытой страницы и т. п.), приход
   * НЕ уходит: экран показывал бы одного поставщика, а долг лёг бы на другого.
   */
  const unseen = supplierId !== '' && !supplier;

  // Только юрлица ВЫБРАННОГО поставщика: чужое API отвергнет, а база не пропустит (PR #168).
  const entities = supplier?.legalEntities.filter((le) => le.active) ?? [];
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const ready = Number(amount) > 0 && price !== '' && Number(price) >= 0 && !unseen;

  // Shown, not computed-and-sent: the arithmetic that decides money happens on the server. This line is
  // only so the person can see he typed what he meant.
  const preview =
    packed && ready
      ? `${qty(Number(amount) * Number(material.packSize))} ${material.unit} · ${MONEY.format(
          Number(price) / Number(material.packSize),
        )}/${material.unit}`
      : null;

  const submit = () =>
    start(async () => {
      setError(null);
      const who = {
        ...(supplierId ? { supplierId } : {}),
        ...(supplierId && legalEntityId ? { legalEntityId } : {}),
      };
      const res = await callAction(() => intakeAction(
        material.id,
        packed
          ? { packs: Number(amount), packPrice: Number(price), ...who }
          : { qty: Number(amount), unitPrice: Number(price), ...who },
      ));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Приход">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Пришло: {material.name}</h2>
          <button type="button" className="btn small" onClick={onClose}>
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

          <div className="sheet-s">
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 8rem' }}>
                Сколько {packed ? material.packUnit : material.unit}
                <input
                  type="number"
                  min={0.001}
                  step={0.001}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  autoFocus
                  aria-label="Количество"
                />
              </label>
              <label className="fixed" style={{ flex: '1 1 8rem' }}>
                Цена за {packed ? material.packUnit : material.unit}, ₽
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  aria-label="Цена"
                />
              </label>
            </div>
            {/* Type what the invoice says. The conversion is the system's problem, not yours. */}
            <div className="faint">
              {packed
                ? `Как в накладной: сколько ${material.packUnit} и почём одна. Пересчёт в ${material.unit} — наша забота.`
                : `В ${material.unit}, как считается расход.`}
            </div>
            {preview && <div className="faint">Встанет на склад: {preview}</div>}
          </div>

          <div className="sheet-s">
            {unseen && (
              <div className="banner err" role="alert">
                <span aria-hidden>✕</span>
                <span>Поставщика этого материала нет в списке — обновите страницу, прежде чем приходовать.</span>
              </div>
            )}
            {offered.length === 0 && !suppliersCapped ? (
              <div className="faint">
                Поставщиков пока нет, и этот приход не попадёт ни в чей долг.{' '}
                <Link href="/suppliers">Завести поставщика →</Link>
              </div>
            ) : (
              <>
                <div className="row">
                  <label className="fixed" style={{ flex: '1 1 10rem' }}>
                    Поставщик
                    <select
                      aria-label="Поставщик"
                      value={supplierId}
                      onChange={(e) => {
                        setSupplierId(e.target.value);
                        // Юрлицо прежнего поставщика с новым не едет.
                        setLegalEntityId('');
                      }}
                    >
                      {!defaultSupplierId && <option value="">— не указан —</option>}
                      {offered.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="fixed" style={{ flex: '1 1 10rem' }}>
                    Юрлицо
                    <select
                      aria-label="Юрлицо"
                      value={legalEntityId}
                      onChange={(e) => setLegalEntityId(e.target.value)}
                      disabled={!supplier || entities.length === 0}
                    >
                      <option value="">— не указано —</option>
                      {entities.map((le) => (
                        <option key={le.id} value={le.id}>
                          {le.legalName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="faint">
                  {supplier
                    ? `Сумма прихода добавится к долгу «${supplier.name}».`
                    : 'Без поставщика приход не попадёт ни в чей долг.'}
                  {defaultSupplierId && supplier?.id === defaultSupplierId && ' Это поставщик этого материала по умолчанию.'}
                </div>
                {suppliersCapped && <SupplierSearch search={finder} />}
              </>
            )}
          </div>
        </div>

        <div className="sheet-f">
          <span className="faint">Себестоимость пересчитается по средней.</span>
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Приходуем…' : 'Оприходовать'}
          </button>
        </div>
      </div>
    </div>
  );
}

function AdjustSheet({ material, onClose }: { material: Material; onClose: () => void }) {
  const packed = Boolean(material.packSize && material.packUnit);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Entered in packs when the thing comes in packs — because the person is holding bottles, not litres.
  const inUnits = packed && delta !== '' ? Number(delta) * Number(material.packSize) : Number(delta);
  const ready = delta !== '' && Number(delta) !== 0 && reason.trim() !== '';

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await callAction(() => adjustAction(material.id, inUnits, reason.trim()));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Поправить остаток">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Поправить: {material.name}</h2>
          <button type="button" className="btn small" onClick={onClose}>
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

          <div className="sheet-s">
            <div className="faint">Сейчас на складе: {stockLine(material.stockQty, material)}</div>
            <label>
              Насколько изменить ({packed ? material.packUnit : material.unit})
              <input
                type="number"
                step={0.001}
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                autoFocus
                placeholder="-1"
                aria-label="Изменение"
              />
            </label>
            <div className="faint">
              Минус — убыло (отдали, разлили), плюс — нашлось. {packed && delta !== '' && Number(delta) !== 0
                ? `Это ${qty(inUnits)} ${material.unit}.`
                : ''}
            </div>
          </div>

          <div className="sheet-s">
            <label>
              Причина
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="отдали соседям по оптовой цене"
                aria-label="Причина"
              />
            </label>
            {/* Required, and not as bureaucracy: an unexplained correction and a theft look identical in
                six months. The reason is the only thing that tells them apart. */}
            <div className="faint">Без причины нельзя — через полгода вы не вспомните, куда делась банка.</div>
          </div>
        </div>

        <div className="sheet-f">
          <span className="faint">На долг поставщику не влияет.</span>
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Правим…' : 'Поправить'}
          </button>
        </div>
      </div>
    </div>
  );
}
