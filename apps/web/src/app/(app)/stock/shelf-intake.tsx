'use client';

import { useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import type { ShelfItem } from '@/lib/shelf';
import type { IntakeSupplier } from '@/lib/supplier-format';
import { fromCents, money, parseMoneyInput } from '@/lib/format';
import { parseQtyInput, pluralPack, priceLabel, qty, shelfStock } from '@/lib/stock-format';
import { intakeAction } from './shelf-actions';
import { SupplierSearch, useSupplierSearch, withFound } from './supplier-search';
import { callAction } from '@/lib/call-action';

/**
 * «Пришло»: how many and at what price. OWNER/ADMIN — the master never sees this sheet. The price is not
 * optional: the consumption report counts roubles, and a free bottle would make the week look cheaper.
 */
export function ShelfIntake({
  item,
  onClose,
  suppliers = [],
  defaultSupplierId = null,
  suppliersCapped = false,
}: {
  item: ShelfItem;
  onClose: () => void;
  /** The org's suppliers. None — no choice is shown and nothing is sent (the API keeps its default). */
  suppliers?: IntakeSupplier[];
  /** The item's default supplier: an intake without a choice lands on it, so it starts SELECTED. */
  defaultSupplierId?: string | null;
  /** The list stopped at the API's hundred: offer the search, or anyone past it could not be chosen. */
  suppliersCapped?: boolean;
}) {
  const packed = Boolean(item.packSize && item.packUnit && Number(item.packSize) > 0);
  const [count, setCount] = useState('');
  const [price, setPrice] = useState('');
  // '' — «Без поставщика». Archived suppliers stay out, except the item's own default: it is where the debt
  // would go, and the sheet must show that rather than hide it.
  const [supplierId, setSupplierId] = useState(defaultSupplierId ?? '');
  // Found by search are added to the list, never replace it; the chosen one always stays among the options.
  const finder = useSupplierSearch((s) => setSupplierId(s.id));
  const choices = withFound(suppliers, finder.found).filter(
    (s) => s.active || s.id === defaultSupplierId || s.id === supplierId,
  );
  // A capped list offers the choice even if nobody in it is usable: the search can still find someone.
  const offered = choices.length > 0 || suppliersCapped;
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = parseQtyInput(count);
  // Money goes through the project's one money parser: kopecks, never a float on the way in.
  const cents = parseMoneyInput(price);
  const ready = n !== null && n > 0 && cents !== null && cents > 0n && !pending;
  // The sum, in kopecks; `n` has at most three decimals, so ×1000 keeps it an integer.
  const totalCents =
    n !== null && cents !== null ? (cents * BigInt(Math.round(n * 1000)) + 500n) / 1000n : null;

  const save = () =>
    start(async () => {
      setError(null);
      const p = Number(fromCents(cents!));
      // The pack this sheet converted with travels along: if it changed meanwhile, «2 бутылки» would be a
      // different number of litres, and the API refuses rather than book them.
      const seen = item.packSize === null ? null : Number(item.packSize);
      // Offered a choice — send it, «Без поставщика» as an explicit null (else the API would fall back to
      // the default the person just declined). No choice offered — send nothing, as before.
      const supplier = offered ? { supplierId: supplierId === '' ? null : supplierId } : {};
      const res = await callAction(() => intakeAction(
        item.id,
        packed
          ? { packs: n!, packPrice: p, packSize: seen, unit: item.unit, ...supplier }
          : { qty: n!, unitPrice: p, packSize: seen, unit: item.unit, ...supplier },
      ));
      if ('error' in res) setError(res.error);
      else onClose();
    });

  return (
    <SheetBackdrop onClose={onClose} label={`Пришло: ${item.name}`}>
      <form
        className="sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save();
        }}
      >
        <div className="sheet-h">
          <h2 className="shelf-title">Пришло: {item.name}</h2>
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b shelf-sheet">
          <div className="faint">Сейчас на полке: {shelfStock(item)}</div>
          <label>
            Сколько пришло, {packed ? pluralPack(5, item.packUnit!) : item.unit}
            <input inputMode="decimal" value={count} onChange={(e) => setCount(e.target.value)} autoFocus />
          </label>
          <label>
            {priceLabel(item)}
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          {offered && (
            <label>
              Поставщик
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Без поставщика</option>
                {choices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {suppliersCapped && <SupplierSearch search={finder} />}
          {n !== null && n > 0 && (packed || (totalCents !== null && totalCents > 0n)) && (
            <div className="faint">
              {packed && `Это ${qty(Math.round(n * Number(item.packSize) * 1000) / 1000)} ${item.unit}`}
              {packed && totalCents !== null && totalCents > 0n && ', '}
              {totalCents !== null && totalCents > 0n && `${packed ? 'всего' : 'Всего'} ${money(fromCents(totalCents))}`}.
            </div>
          )}
          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="sheet-f">
          <button type="submit" className="btn primary fixed" disabled={!ready}>
            {pending ? 'Сохраняем…' : 'Записать приход'}
          </button>
        </div>
      </form>
    </SheetBackdrop>
  );
}
