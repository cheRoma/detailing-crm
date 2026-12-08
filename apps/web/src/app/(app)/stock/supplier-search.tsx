'use client';

import { useState, useTransition } from 'react';
import type { IntakeSupplier } from '@/lib/supplier-format';
import { searchSuppliersAction } from './actions';
import { callAction } from '@/lib/call-action';

/**
 * Поиск поставщика за краем первой сотни — общий для обоих листов прихода (учёт и «Полка»). Список
 * поставщиков API отдаёт не больше ста; кто за краем, находится по названию или телефону.
 *
 * Найденные НАКАПЛИВАЮТСЯ, а не заменяют прежних: поставщик, выбранный по прошлому поиску, обязан
 * остаться среди вариантов, иначе следующий поиск сделал бы выбор «невидимым». Один активный ответ — это и
 * есть выбор (`onSingle`); больше — человек выбирает в списке.
 */
export function useSupplierSearch(onSingle: (s: IntakeSupplier) => void) {
  const [found, setFound] = useState<IntakeSupplier[]>([]);
  const [query, setQuery] = useState('');
  const [searching, startSearch] = useTransition();
  const [note, setNote] = useState<string | null>(null);

  const search = () =>
    startSearch(async () => {
      setNote(null);
      const res = await callAction(() => searchSuppliersAction(query));
      if ('error' in res) return setNote(res.error);
      setFound((prev) => [...prev.filter((p) => !res.suppliers.some((r) => r.id === p.id)), ...res.suppliers]);
      const usable = res.suppliers.filter((s) => s.active);
      if (usable.length === 0) setNote('Никого не нашли. Проверьте название или телефон.');
      else if (usable.length === 1) onSingle(usable[0]);
      else setNote(`Нашли ${usable.length} — выберите в списке «Поставщик».`);
    });

  return { found, query, setQuery, searching, note, search };
}

/** The listed suppliers plus the ones found by search, each once — the list first. */
export function withFound(listed: IntakeSupplier[], found: IntakeSupplier[]): IntakeSupplier[] {
  return [...listed, ...found.filter((f) => !listed.some((s) => s.id === f.id))];
}

/** The search row, shown only when the list is capped. */
export function SupplierSearch({ search }: { search: ReturnType<typeof useSupplierSearch> }) {
  const { query, setQuery, searching, note, search: run } = search;
  return (
    <>
      <div className="faint">
        Поставщиков больше сотни — в списке показаны первые 100 по названию. Нужного нет — найдите его по
        названию или телефону.
      </div>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim() !== '') {
              // Inside the shelf sheet's <form>: Enter searches, it does not submit the intake.
              e.preventDefault();
              run();
            }
          }}
          placeholder="название или телефон"
          aria-label="Найти поставщика"
          style={{ flex: '1 1 10rem' }}
        />
        <button type="button" className="btn fixed" disabled={query.trim() === '' || searching} onClick={run}>
          {searching ? 'Ищем…' : 'Найти'}
        </button>
      </div>
      {note && <div className="faint">{note}</div>}
    </>
  );
}
