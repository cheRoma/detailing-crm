'use client';

import { useState, useTransition } from 'react';
import { fromCents, money, moneyFromSignedCents, parseMoneyInput, toCents } from '@/lib/format';
import { callAction } from '@/lib/call-action';
import type { ExpenseKind, ExpenseRow, OrderExpenses } from '@/lib/expenses';
import { saveExpensesAction } from './actions';



interface Draft {
  key: number;
  kind: ExpenseKind;
  userId: string;
  amount: string;
  note: string;
}

const KIND_LABEL: Record<ExpenseKind, string> = { PAY: 'Зарплата', FILM: 'Плёнка', OTHER: 'Прочее' };

let seq = 0;
const nextKey = () => ++seq;

function toDraft(row: ExpenseRow): Draft {
  return { key: nextKey(), kind: row.kind, userId: row.userId ?? '', amount: String(Number(row.amount)), note: row.note ?? '' };
}

export function OrderExpensesSection({
  orderId,
  data,
  staff,
}: {
  orderId: string;
  data: OrderExpenses;
  staff: Array<{ id: string; name: string; active: boolean }>;
}) {
  const [rows, setRows] = useState<Draft[]>(() => data.rows.map(toDraft));
  // This snapshot belongs to the draft, not to the most recent server render of the card.
  const [expectedRowIds, setExpectedRowIds] = useState(() => data.rows.map((r) => r.id));
  const [conflict, setConflict] = useState<OrderExpenses | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? data.auto.find((a) => a.userId === id)?.name ?? '—';
  // Picker: active staff, plus anyone already named on this order (an inactive person paid for past work).
  const pickable = staff.filter((s) => s.active || rows.some((r) => r.userId === s.id));

  const cents = (raw: string) => parseMoneyInput(raw) ?? 0n;
  const sum = (kind: ExpenseKind) => rows.filter((r) => r.kind === kind).reduce((a, r) => a + cents(r.amount), 0n);
  const manual = rows.some((r) => r.kind === 'PAY');
  const autoPay = data.auto.reduce((a, r) => a + toCents(r.amount), 0n);
  // Same rule as the API: a PAY row replaces its person's share; everyone else keeps the auto amount.
  const payIds = new Set(rows.filter((r) => r.kind === 'PAY' && r.userId).map((r) => r.userId));
  const stillAuto = data.auto.filter((a) => !payIds.has(a.userId));
  const excluded = data.countsForPayroll === false;
  const draftPay = manual ? sum('PAY') + stillAuto.reduce((a, r) => a + toCents(r.amount), 0n) : autoPay;
  const pay = excluded ? 0n : draftPay;
  const left = toCents(data.total) - toCents(data.materialsCost) - pay - sum('FILM') - sum('OTHER');

  const update = (key: number, patch: Partial<Draft>) => {
    setSaved(false);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const add = (kind: ExpenseKind, userId = '', amount = '') => {
    setSaved(false);
    setRows((rs) => [...rs, { key: nextKey(), kind, userId, amount, note: '' }]);
  };
  const remove = (key: number) => {
    setSaved(false);
    setRows((rs) => rs.filter((r) => r.key !== key));
  };
  const copyAuto = () => {
    setSaved(false);
    setRows((rs) => [
      // A zero auto amount (0 % share, empty pool) is not a salary to edit — and a 0 row would block the save.
      ...data.auto
        .filter((a) => toCents(a.amount) > 0n)
        .map((a) => ({ key: nextKey(), kind: 'PAY' as const, userId: a.userId, amount: String(Number(a.amount)), note: '' })),
      ...rs,
    ]);
  };
  const backToAuto = () => {
    setSaved(false);
    setRows((rs) => rs.filter((r) => r.kind !== 'PAY'));
  };

  const invalid = rows.some((r) => cents(r.amount) <= 0n || (r.kind === 'PAY' && !r.userId));

  const save = () => {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await callAction(() =>
        saveExpensesAction(
          orderId,
          rows.map((r) => ({
            kind: r.kind,
            userId: r.kind === 'PAY' ? r.userId : null,
            amount: Number(fromCents(cents(r.amount))),
            note: r.note.trim() === '' ? null : r.note.trim(),
          })),
          expectedRowIds,
        ),
      );
      if ('error' in res) setError(res.error);
      else if ('conflict' in res) setConflict(res.conflict);
      else {
        setExpectedRowIds(res.saved.rows.map((r) => r.id));
        setSaved(true);
      }
    });
  };

  if (conflict) {
    return (
      <section className="card" aria-label="Расходы">
        <div className="card-h"><h2>Расходы</h2></div>
        <div className="card-b">
          <p className="banner stale" role="alert">Расходы изменились. Ваши правки не записаны.</p>
          <p>{conflict.locked
            ? 'Неделя уже сведена. Черновик можно сверить, но сохранить его нельзя.'
            : 'Сохранённые строки уже отмечены. Добавьте нужные строки из черновика. Чтобы заменить сумму, снимите отметку со старой строки и выберите свою.'}</p>
          <form onSubmit={(e) => {
            e.preventDefault();
            if (conflict.locked) return;
            const selected = new FormData(e.currentTarget);
            setRows([
              ...conflict.rows.filter((r) => selected.has(`stored-${r.id}`)).map(toDraft),
              ...rows.filter((r) => selected.has(`draft-${r.key}`)),
            ]);
            setExpectedRowIds(conflict.rows.map((r) => r.id));
            setConflict(null);
          }}>
            <fieldset disabled={conflict.locked}>
              <legend>Сейчас в заказе</legend>
              {conflict.rows.length === 0 && <p>Расходов нет.</p>}
              {conflict.rows.map((r) => (
                <label key={r.id} className="row">
                  <input type="checkbox" className="fixed" name={`stored-${r.id}`} defaultChecked />
                  {KIND_LABEL[r.kind]} · {money(r.amount)} {r.userName} {r.note}
                </label>
              ))}
            </fieldset>
            <fieldset disabled={conflict.locked}>
              <legend>Ваш черновик</legend>
              {rows.length === 0 && <p>В черновике нет строк.</p>}
              {rows.map((r) => (
                <label key={r.key} className="row">
                  <input type="checkbox" className="fixed" name={`draft-${r.key}`} />
                  {KIND_LABEL[r.kind]} · {money(fromCents(cents(r.amount)))} {r.userId && nameOf(r.userId)} {r.note}
                </label>
              ))}
            </fieldset>
            {!conflict.locked && <button className="btn primary" type="submit">Перенести выбранное в форму</button>}
          </form>
        </div>
      </section>
    );
  }

  if (data.locked) {
    return (
      <section className="card" aria-label="Расходы">
        <div className="card-h">
          <h2>Расходы</h2>
          <div className="right sum tnum">Осталось студии {money(data.studioLeft)}</div>
        </div>
        <div className="card-b">
          <p className="faint" style={{ marginTop: 0 }}>Неделя этого заказа уже сведена — расходы поменять нельзя.</p>
          {excluded && <p>Работы исключены из зарплаты как повторные. Записанные суммы остались в истории.</p>}
          <ul className="plain">
            {data.auto.filter((a) => !data.rows.some((r) => r.kind === 'PAY' && r.userId === a.userId)).map((a) => (
              <li key={a.userId}>Зарплата · {a.name} · {money(a.amount)} (по долям услуг)</li>
            ))}
            {data.rows.map((r) => (
              <li key={r.id}>
                {KIND_LABEL[r.kind]}
                {r.userName ? ` · ${r.userName}` : ''} · {money(r.amount)}
                {r.note ? ` · ${r.note}` : ''}
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  return (
    <section className="card" aria-label="Расходы">
      <div className="card-h">
        <h2>Расходы</h2>
      </div>
      <div className="card-b">
        {error && (
          <div className="banner err" role="alert" style={{ marginBottom: '.8rem' }}>
            <span aria-hidden>✕</span>
            <span>{error}</span>
          </div>
        )}

        {excluded ? <p>Работы исключены из зарплаты как повторные. Суммы в строках «Зарплата» не начисляются.</p> : !manual ? (
          <div className="row" style={{ alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '.6rem' }}>
            <p className="faint" style={{ margin: 0 }} data-testid="auto-pay">
              Зарплаты считаются по долям услуг:{' '}
              {data.auto.length === 0 ? 'мастер не назначен' : data.auto.map((a) => `${a.name} ${money(a.amount)}`).join(', ')}.
            </p>
            <button type="button" className="btn small fixed" onClick={copyAuto} disabled={pending}>
              Вписать вручную
            </button>
          </div>
        ) : (
          <div className="row" style={{ alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '.6rem' }}>
            <p className="faint" style={{ margin: 0 }}>
              Кому зарплата вписана ниже, тот получает её вместо своей доли.
              {stillAuto.some((a) => toCents(a.amount) > 0n) && (
                <span data-testid="still-auto">
                  {' '}По долям услуг: {stillAuto.filter((a) => toCents(a.amount) > 0n).map((a) => `${a.name} ${money(a.amount)}`).join(', ')}.
                </span>
              )}
            </p>
            <button type="button" className="btn small fixed" onClick={backToAuto} disabled={pending}>
              Вернуть авторасчёт
            </button>
          </div>
        )}

        {/* Locked while saving: an edit typed during the request would otherwise sit next to «Сохранено»
            that describes the version sent, not the one on screen. */}
        <fieldset disabled={pending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        {rows.map((r) => (
          <div key={r.key} className="row" style={{ alignItems: 'flex-end', marginBottom: '.5rem' }} data-testid="expense-row">
            <label className="fixed" style={{ flex: '0 1 8rem' }}>
              Вид
              <select value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value as ExpenseKind, userId: '' })}>
                <option value="PAY" disabled={excluded}>Зарплата</option>
                <option value="FILM">Плёнка</option>
                <option value="OTHER">Прочее</option>
              </select>
            </label>
            {r.kind === 'PAY' ? (
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Сотрудник
                <select value={r.userId} onChange={(e) => update(r.key, { userId: e.target.value })}>
                  <option value="">— выберите —</option>
                  {pickable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.active ? '' : ' (неактивен)'}
                    </option>
                  ))}
                  {r.userId && !pickable.some((s) => s.id === r.userId) && <option value={r.userId}>{nameOf(r.userId)}</option>}
                </select>
              </label>
            ) : (
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Комментарий
                <input
                  value={r.note}
                  maxLength={200}
                  onChange={(e) => update(r.key, { note: e.target.value })}
                  placeholder={r.kind === 'FILM' ? 'Hexis, 3 рулона' : 'арматурщик, клипсы'}
                />
              </label>
            )}
            <label className="fixed" style={{ flex: '0 1 8rem' }}>
              Сумма, ₽
              <input inputMode="decimal" value={r.amount} onChange={(e) => update(r.key, { amount: e.target.value })} />
            </label>
            <button type="button" className="btn small fixed" aria-label="Убрать строку" onClick={() => remove(r.key)}>
              ✕
            </button>
          </div>
        ))}

        <div className="row" style={{ gap: '.4rem', marginTop: '.4rem' }}>
          <button type="button" className="btn small fixed" disabled={excluded} onClick={() => add('PAY')}>
            + зарплата
          </button>
          <button type="button" className="btn small fixed" onClick={() => add('FILM')}>
            + плёнка
          </button>
          <button type="button" className="btn small fixed" onClick={() => add('OTHER')}>
            + прочее
          </button>
        </div>
        </fieldset>

        <p className="tnum" style={{ margin: '1rem 0 .4rem' }} data-testid="studio-left">
          Заказ {money(data.total)}
          {toCents(data.materialsCost) > 0n ? ` − материалы ${money(data.materialsCost)}` : ''} − зарплаты{' '}
          {money(fromCents(pay))} − плёнка {money(fromCents(sum('FILM')))} − прочее {money(fromCents(sum('OTHER')))} ={' '}
          <strong>осталось студии {moneyFromSignedCents(left)}</strong>
        </p>
        {left < 0n && <p className="danger-text" style={{ margin: '0 0 .4rem' }}>Заказ в минусе: расходы больше суммы заказа.</p>}

        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="faint">{saved ? 'Сохранено' : ''}</span>
          <button type="button" className="btn primary fixed" onClick={save} disabled={pending || invalid}>
            Сохранить расходы
          </button>
        </div>
      </div>
    </section>
  );
}
