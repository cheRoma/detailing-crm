'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { fromCents, parseMoneyInput } from '@/lib/format';
import type { StockMode } from '@/lib/shelf';
import { openingUnitCents, parseQtyInput, pluralPack, priceLabel, qty, shelfStock, stockLine } from '@/lib/stock-format';
import type { Material } from '@/lib/stock';
import { Scanner } from '../scanner';
import { applyInventoryAction } from './actions';
import { callAction } from '@/lib/call-action';

/**
 * The stock-take: walking the shelf with a phone.
 *
 * The shape of this screen comes from what the job actually is. A person is standing in front of forty
 * bottles, holding one of them, and must not have to look for it in a list — so the scan puts the bottle
 * in front of him, he types the number he sees, and moves on. Counted rows drop out of the way.
 *
 * And the discrepancies are shown BEFORE anything is applied, never after. A recount is the only moment
 * a studio ever learns that a canister walked off, and «мы списали 3 л, вы не заметили» is not a thing a
 * system gets to say quietly. He sees «было 12 л, стало 9 л, −3 л, это −1 860 ₽», and then he decides.
 */

const MONEY = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });

/**
 * What was typed for one item. `full` is the only field in ACCOUNTING (packs where packs exist, as before)
 * and for a pack-less item on the shelf; with a pack on the shelf it is the FULL packs and `rest` is what
 * is left in the opened one, in units. `price` — the opening price, asked only when the item has none.
 */
interface Counted {
  full: string;
  rest: string;
  price: string;
  /**
   * The stock the screen showed WHEN this item was counted — the premise sent as `expectedStockQty`. Kept
   * with the count, not re-read from the list: after a refresh the list carries the new figure, and a
   * count taken against the old one must still be refused, not quietly re-based.
   */
  expected: string;
  /**
   * The count already in consumption units, and the pack it was converted with. Applied as stored — never
   * re-converted with the CURRENT pack: if somebody changed the pack meanwhile, «1 бутылка» would quietly
   * become a different number of litres while `expected` still matched. A changed pack drops the count.
   */
  qty: number;
  packSize: string | null;
  /** The unit the count was typed in — «500» is ml or l only through it. Sent; a changed unit drops the count. */
  unit: string;
  /** The opening price as typed and its basis (per pack or per unit), fixed at the moment of the count. */
  opening: { openingPackPrice: number } | { openingUnitPrice: number } | null;
}

const EMPTY = { full: '', rest: '', price: '' };

const hasPack = (m: Material) => Boolean(m.packSize && m.packUnit && Number(m.packSize) > 0);

/**
 * Counted in PACKS where the thing comes in packs — he is holding bottles, not litres. On the shelf: full
 * packs × size + what is in the opened one.
 *
 * Rounded to three decimals, which is not fussiness: `0.1 * 3` is `0.30000000000000004` in a browser, the
 * API accepts three decimal places, and the request would come back 400 — or worse, sail through and put
 * float noise into a stock figure. Three decimals is what the shelf is kept in anyway.
 */
function toUnits(m: Material, c: Pick<Counted, 'full' | 'rest'>, mode: StockMode): number | null {
  const split = mode === 'SHELF' && hasPack(m);
  // An empty «в начатой» is none; an empty main field is «not counted yet».
  const full = parseQtyInput(c.full) ?? (split && c.full.trim() === '' && c.rest.trim() !== '' ? 0 : null);
  const rest = split ? (c.rest.trim() === '' ? 0 : parseQtyInput(c.rest)) : 0;
  if (full === null || rest === null) return null;
  const units = hasPack(m) ? full * Number(m.packSize) + rest : full;
  return Math.round(units * 1000) / 1000;
}

/** The opening price, typed — through the project's one money parser; null while it is not a price > 0. */
function openingPrice(raw: string): number | null {
  const cents = parseMoneyInput(raw);
  return cents === null || cents <= 0n ? null : Number(fromCents(cents));
}

/** The API's own words for it — OPENING_PRICE_TOO_SMALL — said in the sheet before it is sent. */
const TOO_SMALL = 'Цена за единицу меньше копейки — заведите единицу крупнее (л вместо мл)';

/** The opening price per UNIT rounds to 0.00 — what the API refuses (`avg_cost` has two decimals). */
function openingTooSmall(m: Material, raw: string): boolean {
  const cents = parseMoneyInput(raw);
  if (cents === null || cents <= 0n) return false;
  return openingUnitCents(cents, m, 'pack') < 1n;
}

/**
 * What one unit of the item is worth in the preview: its average, or — for an item priced right here, at
 * its first count — the opening price as the API will store it. Without the second, the shortage of a
 * freshly priced item would read 0 ₽ on screen and real roubles in the report.
 */
function unitValue(m: Material, value: Counted, actual: number, mode: StockMode): number {
  if (!(value.opening && needsPrice(m, actual, mode))) return Number(m.avgCost);
  const [basis, price] =
    'openingPackPrice' in value.opening
      ? (['pack', value.opening.openingPackPrice] as const)
      : (['unit', value.opening.openingUnitPrice] as const);
  return Number(openingUnitCents(BigInt(Math.round(price * 100)), m, basis)) / 100;
}

/**
 * The shelf asks «почём брали последний раз» for an item that has no price yet and is counted above zero —
 * without it the consumption report would value this item at 0 ₽, and the first purchase would average
 * its price with a free bottle. The API refuses the same case (OPENING_PRICE_REQUIRED).
 */
const needsPrice = (m: Material, actual: number, mode: StockMode) =>
  mode === 'SHELF' && Number(m.avgCost) === 0 && actual > 0;

export function InventoryRun({
  materials,
  mode,
  firstCount = [],
}: {
  materials: Material[];
  mode: StockMode;
  /** SHELF: ids of items never counted and never received — their stock is unknown, not zero. */
  firstCount?: string[];
}) {
  const router = useRouter();
  // materialId -> what the person counted, in the unit he counts in (packs where packs exist).
  const [counted, setCounted] = useState<Record<string, Counted>>({});
  const [scanning, setScanning] = useState(false);
  const [current, setCurrent] = useState<Material | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The API's refusal about the item whose sheet was reopened for it — shown inside that sheet. */
  const [sheetNote, setSheetNote] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const [pending, start] = useTransition();

  const unknown = useMemo(() => new Set(firstCount), [firstCount]);
  const isFirst = (m: Material) => mode === 'SHELF' && unknown.has(m.id);

  // A count whose pack changed under it (another admin edited the item, and a refresh brought it in) is
  // no count at all: its litres were converted with the old pack. It drops out and is named on screen.
  // Derived, not deleted: re-counting the item simply replaces the entry.
  const { rows, repacked } = useMemo(() => {
    const out: Array<{ m: Material; value: Counted; actual: number; before: number; delta: number; cost: number }> = [];
    const gone: Array<{ m: Material; what: 'pack' | 'unit' }> = [];
    for (const [id, value] of Object.entries(counted)) {
      // After a refresh an item may be gone from the list (archived meanwhile) — it simply drops out.
      const m = materials.find((x) => x.id === id);
      if (!m) continue;
      if ((m.packSize ?? null) !== value.packSize) {
        gone.push({ m, what: 'pack' });
        continue;
      }
      if (m.unit !== value.unit) {
        gone.push({ m, what: 'unit' });
        continue;
      }
      const actual = value.qty;
      const before = Number(value.expected);
      const delta = actual - before;
      out.push({ m, value, actual, before, delta, cost: delta * unitValue(m, value, actual, mode) });
    }
    return { rows: out, repacked: gone };
  }, [counted, materials, mode]);
  const countedIds = new Set(rows.map((r) => r.m.id));

  const changed = rows.filter((r) => Math.abs(r.delta) >= 0.001);
  const loss = changed.filter((r) => r.delta < 0).reduce((s, r) => s + r.cost, 0);

  const onCode = (code: string) => {
    setScanning(false);
    const found = materials.find((m) => m.barcode === code);
    if (!found) {
      // Mid-recount is the wrong moment to be creating materials — his hands are full and the count is
      // half-done. Name the bottle, move on, deal with it after.
      setError(`Код ${code} не привязан ни к одному материалу. Привяжите его на складе — и пересчитайте.`);
      return;
    }
    setError(null);
    setCurrent(found);
  };

  if (applied) {
    return (
      <div className="banner ok" role="status">
        <span aria-hidden>✓</span>
        <span>
          <b>Пересчёт применён.</b>
          Остатки на складе теперь такие, какие вы насчитали. Каждое расхождение записано в историю
          движений — с датой и с тем, кто считал.
        </span>
      </div>
    );
  }

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {repacked.map(({ m, what }) => (
        <div key={m.id} className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            {what === 'pack' ? 'Тару' : 'Единицу'} «{m.name}» поменяли, пока вы считали — посчитайте её заново.
          </span>
        </div>
      ))}

      <div className="row" style={{ marginBottom: '.8rem' }}>
        <button type="button" className="btn primary fixed" onClick={() => setScanning(true)}>
          Сканировать банку
        </button>
        <span className="faint fixed">
          Посчитано: {rows.length} из {materials.length}
        </span>
      </div>

      {/* Not yet counted — so he can see what is left, and pick one up by hand if its code is gone. */}
      <section className="card">
        <div className="card-h">
          <h2>Осталось обойти</h2>
        </div>
        <div className="card-b">
          {materials.filter((m) => !countedIds.has(m.id)).length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Всё посчитано.</p>
          ) : (
            <table>
              <tbody>
                {materials
                  .filter((m) => !countedIds.has(m.id))
                  .map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}</td>
                      <td className="muted">
                        {mode === 'SHELF'
                          ? shelfStock({ ...m, counted: !isFirst(m) })
                          : stockLine(m.stockQty, m)}
                      </td>
                      <td className="right">
                        <button type="button" className="btn small fixed" onClick={() => setCurrent(m)}>
                          Посчитать
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {rows.length > 0 && (
        <section className="card">
          <div className="card-h">
            <h2>Расхождения</h2>
            {loss < 0 && <div className="right sum">{MONEY.format(loss)}</div>}
          </div>
          <div className="card-b">
            <table>
              <thead>
                <tr>
                  <th>Материал</th>
                  <th>Было</th>
                  <th>Стало</th>
                  <th className="right">Разница</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.m.id}>
                    <td>{r.m.name}</td>
                    <td className="muted">
                      {isFirst(r.m) ? 'впервые' : `${qty(r.before)} ${r.m.unit}`}
                    </td>
                    <td>{qty(r.actual)} {r.m.unit}</td>
                    <td className="num">
                      {Math.abs(r.delta) < 0.001 ? (
                        <span className="faint">сходится</span>
                      ) : (
                        <span style={{ color: r.delta < 0 ? 'var(--danger-ink)' : 'var(--ok-ink)' }}>
                          {r.delta > 0 ? '+' : ''}
                          {qty(r.delta)} {r.m.unit}
                          {Math.abs(r.cost) >= 1 && <span className="faint"> · {MONEY.format(r.cost)}</span>}
                        </span>
                      )}
                    </td>
                    <td className="right">
                      {/* One wrong entry is fixed in place — not by starting the walk again. */}
                      <button
                        type="button"
                        className="btn small fixed"
                        aria-label={`Изменить: ${r.m.name}`}
                        onClick={() => setCurrent(r.m)}
                      >
                        Изменить
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* The number that makes a recount worth doing. Said out loud, before he applies it. */}
            {loss < 0 && (
              <div className="banner stale" role="status" style={{ marginBottom: 0 }}>
                <span aria-hidden>!</span>
                <span>
                  <b>Недостача на {MONEY.format(Math.abs(loss))}.</b>
                  Это разница между тем, что система считала, и тем, что стоит на полке. Пересчёт её
                  зафиксирует — но не объяснит. Объяснение — ваше.
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
        <button
          type="button"
          className="btn primary fixed"
          disabled={rows.length === 0 || pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await callAction(() => applyInventoryAction(
                // The premise travels with the count: «я насчитал 4, а система показывала 10». If the 10
                // is no longer true, the server says so rather than overwriting whatever happened since.
                // Quantity and opening price exactly as recorded at the count — see `Counted`.
                rows.map((r) => ({
                  materialId: r.m.id,
                  actualQty: r.actual,
                  expectedStockQty: r.before,
                  packSize: r.value.packSize === null ? null : Number(r.value.packSize),
                  unit: r.value.unit,
                  ...(r.value.opening && needsPrice(r.m, r.actual, mode) ? r.value.opening : {}),
                })),
              ));
              if (!res) {
                setApplied(true);
                return;
              }
              if ('reopen' in res && res.reopen) {
                const m = materials.find((x) => x.id === res.reopen);
                if (m) {
                  setSheetNote(res.error);
                  setCurrent(m);
                  return;
                }
              }
              if ('stale' in res && res.stale) {
                // Fresh figures from the server, and the stale item out of the count: it has to be counted
                // again against what is there NOW, or the recount would erase whatever moved it. Dropped by
                // id — a name may belong to two items, and the other one's count is still good.
                const { materialId, kind } = res.stale;
                if (materialId) {
                  setCounted((c) => Object.fromEntries(Object.entries(c).filter(([id]) => id !== materialId)));
                }
                router.refresh();
                // The pack text already says «посчитайте её заново».
                setError(
                  kind === 'pack'
                    ? res.error
                    : `${res.error}. Обновите — данные уже обновлены, посчитайте эту позицию заново.`,
                );
                return;
              }
              setError(res.error);
            })
          }
        >
          {/* On the shelf every counted item counts — «посчитали, всё сошлось» is a point the report starts
              from; in ACCOUNTING only the ones that moved write anything. */}
          {pending ? 'Применяем…' : `Применить пересчёт (${mode === 'SHELF' ? rows.length : changed.length})`}
        </button>
      </div>

      {scanning && <Scanner onCode={onCode} onClose={() => setScanning(false)} />}
      {current && (
        <CountSheet
          material={current}
          mode={mode}
          first={isFirst(current)}
          initial={counted[current.id] ?? EMPTY}
          notice={sheetNote}
          onDone={(value) => {
            // Re-opened to fix an entry: the premise stays the one the item was first counted against — a
            // corrected price must not quietly re-base the count on whatever the list shows now. A changed
            // pack makes it a new count, with a new premise.
            setCounted((c) => {
              const prev = c[current.id];
              const keep = prev && prev.packSize === value.packSize && prev.unit === value.unit;
              return { ...c, [current.id]: keep ? { ...value, expected: prev.expected } : value };
            });
            setSheetNote(null);
            setCurrent(null);
            // NOT straight back to the camera, and this was learned the hard way: reopening it here puts
            // the lens back on the bottle still in his hand, the same code is read again, and the same
            // sheet springs open — a carousel you escape by putting the bottle down. He presses
            // «Сканировать банку» when he has picked up the next one, which is the moment he is actually
            // ready for it.
          }}
          onClose={() => {
            setSheetNote(null);
            setCurrent(null);
          }}
        />
      )}
    </>
  );
}

function CountSheet({
  material,
  mode,
  first,
  initial,
  notice,
  onDone,
  onClose,
}: {
  material: Material;
  mode: StockMode;
  /** Never counted on the shelf: there is no «system figure» to compare with, so no «больше/меньше». */
  first: boolean;
  initial: Pick<Counted, 'full' | 'rest' | 'price'>;
  /** Why the sheet was reopened (the API's refusal about this item), if it was. */
  notice?: string | null;
  onDone: (value: Counted) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState({ full: initial.full, rest: initial.rest, price: initial.price });
  const set = (k: keyof typeof value) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValue((v) => ({ ...v, [k]: e.target.value }));
  const packed = hasPack(material);
  const shelf = mode === 'SHELF';
  // Two fields — full packs and the opened one — only on the shelf: that is how Slava reads a shelf.
  const split = shelf && packed;
  const typed = value.full.trim() !== '' || (split && value.rest.trim() !== '');
  const actual = typed ? toUnits(material, value, mode) : null;
  const fullNum = parseQtyInput(value.full);
  // Full packs are whole: «2,5 полных» is a half-empty bottle, and it goes into «в начатой».
  const fullNotWhole = split && fullNum !== null && !Number.isInteger(fullNum);
  const bad = typed && (actual === null || fullNotWhole);
  const restNum = split ? parseQtyInput(value.rest) : null;
  // Not blocked: a bottle topped up from a canister can hold more than its label. But worth a second look.
  const restTooBig = restNum !== null && restNum >= Number(material.packSize);
  const askPrice = actual !== null && needsPrice(material, actual, mode);
  const priceTooSmall = askPrice && openingPrice(value.price) !== null && openingTooSmall(material, value.price);
  const priceOk = !askPrice || (openingPrice(value.price) !== null && !priceTooSmall);
  const delta = actual !== null ? actual - Number(material.stockQty) : 0;

  return (
    <SheetBackdrop onClose={onClose} label="Посчитать">
      <div className="sheet">
        <div className="sheet-h">
          <h2 className="shelf-title">{material.name}</h2>
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {notice && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{notice}</span>
            </div>
          )}
          <div className="sheet-s">
            <div className="faint">
              {first ? (
                'Считаем впервые'
              ) : shelf ? (
                <>По учёту: {shelfStock({ ...material, counted: true })}</>
              ) : (
                <>Система считает: {stockLine(material.stockQty, material)}</>
              )}
            </div>
            {split ? (
              <div className="row">
                <label>
                  Полных, {pluralPack(5, material.packUnit!)}
                  <input type="text" inputMode="numeric" value={value.full} autoFocus onChange={set('full')} />
                </label>
                <label>
                  В начатой, {material.unit}
                  <input type="text" inputMode="decimal" value={value.rest} onChange={set('rest')} />
                </label>
              </div>
            ) : shelf ? (
              <label>
                Сколько на полке, {material.unit}
                <input type="text" inputMode="decimal" value={value.full} autoFocus onChange={set('full')} />
              </label>
            ) : (
              <label>
                Сколько на полке ({packed ? material.packUnit : material.unit})
                <input
                  type="number"
                  min={0}
                  step={0.001}
                  value={value.full}
                  autoFocus
                  aria-label="Сколько на полке"
                  onChange={set('full')}
                />
              </label>
            )}
            {fullNotWhole && <div className="faint">Полных — целое число. Неполную посчитайте в «В начатой».</div>}
            {typed && actual === null && !fullNotWhole && (
              <div className="faint">Число, не больше трёх знаков после запятой.</div>
            )}
            {restTooBig && (
              <div className="faint">
                В начатой не меньше целой ({qty(material.packSize!)} {material.unit}) — может, это ещё одна полная?
              </div>
            )}
            {packed && actual !== null && !bad && (
              <div className="faint">
                Это {qty(actual)} {material.unit}.
              </div>
            )}
            {!first && actual !== null && !bad && Math.abs(delta) >= 0.001 && (
              <div className="faint" style={{ color: delta < 0 ? 'var(--danger-ink)' : 'var(--ok-ink)' }}>
                {delta < 0 ? 'Меньше' : 'Больше'}, чем в системе, на {qty(Math.abs(delta))} {material.unit}.
              </div>
            )}
            {askPrice && (
              <label>
                {priceLabel(material)} — почём брали последний раз
                <input type="text" inputMode="decimal" value={value.price} onChange={set('price')} />
              </label>
            )}
            {priceTooSmall && (
              <div className="faint" role="status">
                {TOO_SMALL}
              </div>
            )}
          </div>
        </div>

        <div className="sheet-f">
          <span className="faint">Ничего не применится, пока не подтвердите весь пересчёт.</span>
          <button
            type="button"
            className="btn primary fixed"
            disabled={!typed || bad || !priceOk}
            onClick={() => {
              const price = askPrice ? openingPrice(value.price) : null;
              onDone({
                ...value,
                expected: material.stockQty,
                qty: actual!,
                packSize: material.packSize ?? null,
                unit: material.unit,
                opening: price === null ? null : packed ? { openingPackPrice: price } : { openingUnitPrice: price },
              });
            }}
          >
            Записать
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
