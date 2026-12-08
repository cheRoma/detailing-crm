'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { SHELF_STATES, SHELF_STATE_LABEL, type ShelfItem, type ShelfState } from '@/lib/shelf';
import { packHint, shelfStock } from '@/lib/stock-format';
import { isNumbered, ShelfPill, ShelfThumb, shelfHeading, shelfWhere } from './shelf-bits';
import { ShelfIntake } from './shelf-intake';
import type { IntakeSupplier } from '@/lib/supplier-format';
import { ShelfItemForm } from './shelf-item-form';
import { archiveShelfItemAction, setShelfStateAction } from './shelf-actions';
import { callAction } from '@/lib/call-action';

/**
 * The warehouse in SHELF mode: what is there and where it lies. Every role sees it; the master's one
 * action is the item sheet's «Есть / Кончается / Нет».
 *
 * State colours are the STATUS tokens (a thing running out is a status, not a control); «Заказано» is
 * neutral — it is not a problem any more, somebody is on it.
 */

/**
 * The shelf buttons of the item form. Slava's studio has three shelves, so 1–3 are always offered —
 * the first bottle has to go SOMEWHERE — plus every shelf already in use. Numbers first, in order.
 */
function shelfChoices(items: ShelfItem[]): string[] {
  const all = new Set(['1', '2', '3', ...items.map((i) => i.shelf).filter((s): s is string => !!s)]);
  return [...all].sort((a, b) => {
    const na = isNumbered(a);
    const nb = isNumbered(b);
    if (na && nb) return Number(a) - Number(b);
    if (na !== nb) return na ? -1 : 1;
    return a.localeCompare(b, 'ru');
  });
}

/** The API already sorts by shelf, then name — so first appearance order IS shelf order. */
function groups(items: ShelfItem[]): Array<{ shelf: string | null; items: ShelfItem[] }> {
  const by = new Map<string | null, ShelfItem[]>();
  for (const i of items) by.set(i.shelf, [...(by.get(i.shelf) ?? []), i]);
  return [...by.entries()].map(([shelf, rows]) => ({ shelf, items: rows }));
}

export function ShelfView({
  items,
  canManage,
  startNew = false,
  suppliers = [],
  defaultSupplierOf = {},
  suppliersCapped = false,
}: {
  items: ShelfItem[];
  canManage: boolean;
  /** For the «Пришло» sheet (OWNER/ADMIN): the org's suppliers and each item's default one. */
  suppliers?: IntakeSupplier[];
  defaultSupplierOf?: Record<string, string>;
  suppliersCapped?: boolean;
  /** `/stock?new=1` — open the new-item form straight away (a link from «Помощь» or a bookmark). */
  startNew?: boolean;
}) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  // 'new' — the empty form; an id — editing that item; null — no form.
  const [formFor, setFormFor] = useState<string | null>(startNew ? 'new' : null);
  // «Пришло» for this item id. By id, like `open`: the fresh row after the save, not a stale copy.
  const [intakeFor, setIntakeFor] = useState<string | null>(null);
  const intakeItem = intakeFor ? (items.find((i) => i.id === intakeFor) ?? null) : null;
  const editing = formFor && formFor !== 'new' ? (items.find((i) => i.id === formFor) ?? null) : null;
  const closeForm = () => {
    setFormFor(null);
    // Drop `?new=1`, or a reload would open the form again over a list the person has finished with.
    if (startNew) router.replace('/stock');
  };
  // By id, not by object: after a save the server sends fresh rows, and the sheet must not keep a stale copy.
  const open = items.find((i) => i.id === openId) ?? null;
  const shelves = new Set(items.map((i) => i.shelf).filter((s): s is string => !!s)).size;

  return (
    <main className="work shelf">
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
        <div>
          <h1>Склад</h1>
          <div className="faint">
            {items.length > 0
              ? `${shelves > 0 ? `Полок: ${shelves} · ` : ''}позиций: ${items.length}. Нажмите на позицию, чтобы отметить, что она кончается.`
              : 'Что есть и где лежит.'}
          </div>
        </div>
        {canManage && (
          <div className="row fixed">
            <Link className="btn fixed" href="/stock/inventory">
              Пересчёт
            </Link>
            <Link className="btn fixed" href="/stock/consumption">
              Расход
            </Link>
            <Link className="btn fixed" href="/stock/buy">
              Купить
            </Link>
            <button type="button" className="btn primary fixed" onClick={() => setFormFor('new')}>
              Новая позиция
            </button>
          </div>
        )}
      </header>

      {items.length === 0 && (
        <p className="faint">
          Склад пуст.{' '}
          {canManage ? 'Заведите позиции у полки — с фото и номером полки.' : 'Позиции заводит владелец или администратор.'}
        </p>
      )}

      {groups(items).map((g) => (
        <section key={g.shelf ?? '\u0000none'} className="shelf-group">
          <h2 className="shelf-h">{shelfHeading(g.shelf)}</h2>
          <ul className="shelf-list">
            {g.items.map((i) => (
              <li key={i.id}>
                <button type="button" className="shelf-row" onClick={() => setOpenId(i.id)}>
                  <ShelfThumb item={i} />
                  <span className="shelf-name">
                    <b>{i.name}</b>
                    {i.shelfNote && <small>{i.shelfNote}</small>}
                    <small className="shelf-stock">{shelfStock(i)}</small>
                  </span>
                  <ShelfPill item={i} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {open && (
        <ShelfSheet
          key={open.id}
          item={open}
          onClose={() => setOpenId(null)}
          onIntake={
            canManage
              ? () => {
                  setOpenId(null);
                  setIntakeFor(open.id);
                }
              : null
          }
          onEdit={
            canManage
              ? () => {
                  setOpenId(null);
                  setFormFor(open.id);
                }
              : null
          }
        />
      )}
      {formFor && (formFor === 'new' || editing) && (
        <ShelfItemForm key={formFor} item={editing} shelves={shelfChoices(items)} onClose={closeForm} />
      )}
      {intakeItem && (
        <ShelfIntake
          key={intakeItem.id}
          item={intakeItem}
          suppliers={suppliers}
          defaultSupplierId={defaultSupplierOf[intakeItem.id] ?? null}
          suppliersCapped={suppliersCapped}
          onClose={() => {
            setIntakeFor(null);
            // A refused intake (the pack changed meanwhile) returns before revalidation: without a refresh
            // the reopened sheet would carry the same stale pack and be refused again, forever.
            router.refresh();
          }}
        />
      )}
    </main>
  );
}

function ShelfSheet({
  item,
  onClose,
  onIntake,
  onEdit,
}: {
  item: ShelfItem;
  onClose: () => void;
  /** «Пришло» — OWNER/ADMIN only; null hides the button (the master records no intakes and sees no prices). */
  onIntake: (() => void) | null;
  /** OWNER/ADMIN only; null hides the button. */
  onEdit: (() => void) | null;
}) {
  const hint = packHint(item);
  const [state, setState] = useState<ShelfState>(item.shelfState);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Mirrors the API's `shelfTransition`: only a move INTO scarcity sends a Telegram. Saying so when it
  // will not happen would be the screen promising something the server does not do.
  const announces = state === 'OUT' ? item.shelfState !== 'OUT' : state === 'LOW' && item.shelfState === 'ENOUGH';

  const save = () =>
    start(async () => {
      setError(null);
      const res = await callAction(() => setShelfStateAction(item.id, state));
      if ('error' in res) setError(res.error);
      else onClose();
    });

  const archive = () => {
    const message = [
      `Убрать «${item.name}» с полки?`,
      item.shelfNote,
      `Остаток: ${shelfStock(item)}.`,
      'Позиция исчезнет из новых пересчётов. Прошлые пересчёты и приходы сохранятся.',
    ].filter(Boolean).join('\n');
    if (!window.confirm(message)) return;
    start(async () => {
      setError(null);
      const res = await callAction(() => archiveShelfItemAction(item.id));
      if ('error' in res) setError(res.error);
      else onClose();
    });
  };

  return (
    <SheetBackdrop onClose={onClose} label={item.name}>
      <div className="sheet">
        <div className="sheet-h">
          <h2 className="shelf-title">{item.name}</h2>
          {onEdit && (
            <button type="button" className="btn small" onClick={onEdit}>
              Изменить
            </button>
          )}
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b shelf-sheet">
          <ShelfThumb item={item} big />
          <div>
            На полке: <b>{shelfStock(item)}</b>
            {hint && <span className="faint"> · {hint}</span>}
          </div>
          {item.shelfNote && <div className="faint">{item.shelfNote}</div>}
          {item.orderedAt && (
            <div className="faint">Уже заказано{item.orderedByName ? ` — заказал ${item.orderedByName}` : ''}.</div>
          )}

          {/* BEFORE the button, on purpose: this is the case the screen exists for — a bottle bought
              twice because nobody looked at the top shelf. */}
          {item.shelf && state !== 'ENOUGH' && (
            <div className="banner stale" role="status">
              <span aria-hidden>!</span>
              <span>
                Лежит {shelfWhere(item.shelf)}. Проверь, нет ли там ещё.
              </span>
            </div>
          )}

          {/* The admin's main move at this sheet is the delivery, so it is a full-width button in the body —
              not a third chip in a header that a long name already squeezes on a phone. */}
          {onIntake && (
            <button type="button" className="btn primary" onClick={onIntake}>
              Пришло
            </button>
          )}

          <div className="shelf-seg" role="radiogroup" aria-label="Сколько осталось">
            {SHELF_STATES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={state === s}
                className={state === s ? 'btn sel' : 'btn'}
                onClick={() => setState(s)}
              >
                {SHELF_STATE_LABEL[s]}
              </button>
            ))}
          </div>

          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="sheet-f">
          {onEdit && (
            <button type="button" className="btn" disabled={pending} onClick={archive}>
              Убрать с полки
            </button>
          )}
          {announces && <span className="faint">Если подключён Telegram, владелец и администраторы получат сообщение.</span>}
          <button
            type="button"
            className="btn primary fixed"
            disabled={pending || state === item.shelfState}
            onClick={save}
          >
            {pending ? 'Сохраняем…' : `Отметить «${SHELF_STATE_LABEL[state]}»`}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
