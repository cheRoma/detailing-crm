'use client';

import { useEffect, useState, useTransition } from 'react';
import { money } from '@/lib/format';
import type { MasterRef } from '@/lib/references';
import { masterLabel } from '@/lib/master-hints';
import { setItemMasters } from './actions';

interface Row {
  userId: string;
  sharePct: number;
}

/**
 * Splits one line-item's credit across masters. The API owns the truth (shares sum to 100, no
 * duplicates, all active, order editable); this mirrors those rules so Save is only offered when the
 * request would succeed, and surfaces the API's words if it still refuses.
 */
export function MastersEditor({
  orderId,
  itemId,
  serviceId,
  current,
  masters,
  amounts,
  paySources,
}: {
  orderId: string;
  itemId: string;
  /** Услуга этой позиции — по ней подсказываем, кто её умеет. */
  serviceId: string;
  current: Array<{ userId: string; name: string; sharePct: number }>;
  masters: MasterRef[];
  /** Server-calculated amounts for the saved assignments on this item. */
  amounts: Record<string, string>;
  /** Mixed-pay order: an admin may not know the pay source of a newly selected participant until saving. */
  paySources: Record<string, 'share' | 'expenses'> | null;
}) {
  const [open, setOpen] = useState(false);
  // Only active participants seed the editable rows. An archived assignee cannot be part of a saved
  // split (the API rejects any inactive master), so editing starts from the active ones and the
  // sum-100 rule forces the archived share to be redistributed. The read-only line above still shows
  // the historical split in full. Rates only freeze at delivery, and the editor is hidden once
  // delivered, so redistributing a not-yet-earned share pre-delivery is safe.
  const activeIds = new Set(masters.map((m) => m.id));
  const [rows, setRows] = useState<Row[]>(
    current.filter((c) => activeIds.has(c.userId)).map((c) => ({ userId: c.userId, sharePct: c.sharePct })),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /**
   * Подсказка «кто умеет» — по услуге ЭТОЙ позиции.
   *
   * Спрашиваем при открытии редактора, а не заранее на странице: в заказе несколько позиций с
   * разными услугами, и считать подсказки для всех сразу значит делать работу, которую в девяти
   * случаях из десяти никто не увидит.
   *
   * ПРО ДАТУ здесь не спрашиваем сознательно: заказ уже в работе, он не назначен на будущий день, и
   * «мастер в отпуске» ничего не сказало бы о человеке, который эту работу делает прямо сейчас.
   */
  const [hinted, setHinted] = useState<MasterRef[] | null>(null);
  useEffect(() => {
    if (!open || hinted) return;
    let cancelled = false;
    fetch(`/api/masters?serviceId=${encodeURIComponent(serviceId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MasterRef[] | null) => {
        if (!cancelled && data) setHinted(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, hinted, serviceId]);

  // Пока подсказки не пришли — список со страницы, без ярлыков. Он не должен мигать.
  const options: MasterRef[] = hinted ?? masters;
  const nameOf = (userId: string) => masters.find((m) => m.id === userId)?.name ?? '—';

  // The LAST row holds the balance: its share is 100 minus everyone above it, computed, not typed.
  // So the total is always exactly 100 by construction — set one master to 25 and the other becomes
  // 75 on its own, and with three or four the last one absorbs whatever is left. The only invalid
  // state left to guard is «the rows above already exceed 100», which shows as a negative balance.
  const lastIdx = rows.length - 1;
  const headSum = rows.reduce((s, r, i) => (i === lastIdx ? s : s + (Number.isFinite(r.sharePct) ? r.sharePct : 0)), 0);
  const balance = rows.length ? round2(100 - headSum) : 0;
  const shareOf = (idx: number) => (idx === lastIdx ? balance : rows[idx].sharePct);
  const payLabel = (row: Row, idx: number) => {
    if (paySources?.[row.userId] === 'expenses') return 'Из расходов';
    const saved = current.find((p) => p.userId === row.userId);
    if (saved?.sharePct === shareOf(idx) && amounts[row.userId] !== undefined) return money(amounts[row.userId]);
    return 'После сохранения';
  };
  const over = balance < -0.005;
  const userIds = rows.map((r) => r.userId).filter(Boolean);
  const hasDup = new Set(userIds).size !== userIds.length;
  const allChosen = rows.length > 0 && rows.every((r) => r.userId);
  const canSave = allChosen && !hasDup && !over && !pending;

  // Freeze the computed balance into the row before appending, so the previously-last master keeps
  // the share it was showing instead of snapping back to a stale stored value.
  const freezeBalance = () => rows.map((r, i) => (i === lastIdx ? { ...r, sharePct: balance } : r));

  const splitEven = () => {
    if (rows.length === 0) return;
    const each = round2(100 / rows.length);
    setRows(rows.map((r) => ({ ...r, sharePct: each }))); // last row's stored value is ignored; balance absorbs the rounding remainder
  };

  const save = () => {
    setError(null);
    startTransition(async () => {
      const res = await setItemMasters(
        orderId,
        itemId,
        rows.map((r, i) => ({ userId: r.userId, sharePct: shareOf(i) })),
      );
      if (res?.error) setError(res.error);
      else setOpen(false);
    });
  };

  if (!open) {
    return (
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="faint">
          {current.length === 0
            ? 'Мастера не распределены'
            : current.map((c) => `${c.name} ${trimPct(c.sharePct)}%`).join(' · ')}
        </span>
        <button type="button" className="btn small fixed" onClick={() => setOpen(true)}>
          {current.length === 0 ? 'Распределить' : 'Изменить'}
        </button>
      </div>
    );
  }

  return (
    <div style={{ marginTop: '.4rem' }}>
      {error && (
        <div className="banner err" role="alert" style={{ marginTop: 0 }}>
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}
      {rows.map((row, idx) => (
        <div className="row" key={idx} style={{ alignItems: 'flex-end' }}>
          <div>
            <select
              value={row.userId}
              onChange={(e) => setRows(rows.map((r, i) => (i === idx ? { ...r, userId: e.target.value } : r)))}
              aria-label="Мастер"
            >
              <option value="">— выбрать —</option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {masterLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '0 1 5rem' }}>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              className="nospin"
              // The last row is the balance: read-only, filled to whatever makes the total 100.
              readOnly={idx === lastIdx}
              value={shareOf(idx)}
              onChange={(e) =>
                setRows(rows.map((r, i) => (i === idx ? { ...r, sharePct: Number(e.target.value) } : r)))
              }
              aria-label={`Доля ${nameOf(row.userId)}`}
              title={idx === lastIdx ? 'Остаток до 100% — считается сам' : undefined}
            />
          </div>
          <span className="fixed faint">%</span>
          {row.userId && (
            <span className="fixed tnum faint" style={{ minWidth: '5rem', textAlign: 'right' }}>
              {payLabel(row, idx)}
            </span>
          )}
          {/* Neutral: dropping a master from an unsaved split is reversible and nothing is written
              until «Сохранить». Red belongs to the irreversible, not to a row you are still editing. */}
          <button
            type="button"
            className="btn small fixed"
            aria-label={`Убрать ${nameOf(row.userId)}`}
            onClick={() => setRows(rows.filter((_, i) => i !== idx))}
          >
            −
          </button>
        </div>
      ))}

      <div className="row" style={{ marginTop: '.5rem', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div className="segment">
          <button
            type="button"
            className="btn small fixed"
            disabled={options.length === 0}
            onClick={() => setRows([...freezeBalance(), { userId: '', sharePct: 0 }])}
          >
            ＋ Мастер
          </button>
          {rows.length > 1 && (
            <button type="button" className="btn small fixed" onClick={splitEven}>
              Поровну
            </button>
          )}
        </div>
        {/* Sum is 100 by construction; the only thing to say is when the rows above overshoot it. */}
        {rows.length > 0 &&
          (over ? (
            <span className="tnum danger-text">Перебор на {trimPct(-balance)}% — убавь у других</span>
          ) : (
            <span className="tnum faint">Сумма 100%</span>
          ))}
      </div>

      <div className="row" style={{ marginTop: '.6rem' }}>
        <button type="button" className="btn primary fixed" disabled={!canSave} onClick={save}>
          {pending ? 'Сохраняем…' : 'Сохранить'}
        </button>
        <button type="button" className="btn small fixed" onClick={() => setOpen(false)}>
          Отмена
        </button>
      </div>
    </div>
  );
}

/** «60.00» → «60», «33.33» stays. Shares are stored 2dp; whole percents should not read «60.00». */
function trimPct(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** Shares are 2dp; keep the balance on the same grid so the total lands exactly on 100. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
