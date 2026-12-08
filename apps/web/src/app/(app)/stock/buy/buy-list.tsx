'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ShelfItem } from '@/lib/shelf';
import type { IntakeSupplier } from '@/lib/supplier-format';
import { ShelfPill, ShelfThumb, shelfHeading } from '../shelf-bits';
import { markOrderedAction, unmarkOrderedAction } from '../shelf-actions';
import { ShelfIntake } from '../shelf-intake';
import { callAction } from '@/lib/call-action';

type Result = { ok: true } | { error: string };

const when = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow',
  });

/**
 * A refusal is shown next to its item and the list is refreshed ANYWAY. The one refusal that matters
 * here is «Это уже заказали» — somebody pressed «Заказано» a minute earlier on another phone — and
 * the useful answer to it is the fresh row under «Едет» with that person's name, not an error box.
 */
export function BuyList({
  toOrder,
  coming,
  suppliers,
  defaultSupplierOf,
  suppliersCapped,
}: {
  toOrder: ShelfItem[];
  coming: ShelfItem[];
  /** For the «Пришло» sheet: the org's suppliers and each item's default one. */
  suppliers: IntakeSupplier[];
  defaultSupplierOf: Record<string, string>;
  suppliersCapped: boolean;
}) {
  const router = useRouter();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  // «Привезли» is an intake, not a button press: the bottles that arrived are stock, and without them the
  // next count would read «больше, чем ожидали». The API's intake sets the state itself (ENOUGH clears
  // «Заказано»), so the sheet is the whole action.
  const [arrived, setArrived] = useState<ShelfItem | null>(null);

  const act = (id: string, fn: () => Promise<Result>) =>
    start(async () => {
      const res = await callAction(fn);
      setNotes((n) => {
        const next = { ...n };
        if ('error' in res) next[id] = res.error;
        else delete next[id];
        return next;
      });
      router.refresh();
    });

  const note = (id: string) =>
    notes[id] ? (
      <p className="faint shelf-note" role="status">
        {notes[id]}
      </p>
    ) : null;

  return (
    <main className="work shelf">
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
        <div>
          <h1>Купить</h1>
          <div className="faint">Что кончается и что уже едет. Заказали — нажмите «Заказано», чтобы никто не заказал второй раз.</div>
        </div>
        <div className="row fixed">
          <Link className="btn fixed" href="/stock">
            Склад
          </Link>
        </div>
      </header>

      <section className="shelf-group" aria-label="Надо заказать">
        <h2 className="shelf-h">Надо заказать</h2>
        {toOrder.length === 0 && <p className="faint">Заказывать нечего.</p>}
        <ul className="shelf-list">
          {toOrder.map((i) => (
            <li key={i.id} className="shelf-row static">
              <ShelfThumb item={i} />
              <span className="shelf-name">
                <b>{i.name}</b>
                <small>{[shelfHeading(i.shelf), i.shelfNote].filter(Boolean).join(' · ')}</small>
              </span>
              <ShelfPill item={i} />
              <div className="shelf-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={pending}
                  onClick={() => act(i.id, () => markOrderedAction(i.id))}
                >
                  Заказано
                </button>
              </div>
              {note(i.id)}
            </li>
          ))}
        </ul>
      </section>

      <section className="shelf-group" aria-label="Едет">
        <h2 className="shelf-h">Едет</h2>
        {coming.length === 0 && <p className="faint">Ничего не едет.</p>}
        <ul className="shelf-list">
          {coming.map((i) => (
            <li key={i.id} className="shelf-row static">
              <ShelfThumb item={i} />
              <span className="shelf-name">
                <b>{i.name}</b>
                <small>
                  заказал {i.orderedByName ?? '—'}
                  {i.orderedAt ? `, ${when(i.orderedAt)}` : ''}
                </small>
              </span>
              <ShelfPill item={i} />
              <div className="shelf-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={pending}
                  onClick={() => setArrived(i)}
                >
                  Привезли — на полку
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={pending}
                  onClick={() => act(i.id, () => unmarkOrderedAction(i.id))}
                >
                  Отменить заказ
                </button>
              </div>
              {note(i.id)}
            </li>
          ))}
        </ul>
      </section>

      {arrived && (
        <ShelfIntake
          key={arrived.id}
          item={arrived}
          suppliers={suppliers}
          defaultSupplierId={defaultSupplierOf[arrived.id] ?? null}
          suppliersCapped={suppliersCapped}
          onClose={() => {
            setArrived(null);
            // Saved or not, the list is re-read: the row leaves «Едет» only when the intake made it ENOUGH.
            router.refresh();
          }}
        />
      )}
    </main>
  );
}
