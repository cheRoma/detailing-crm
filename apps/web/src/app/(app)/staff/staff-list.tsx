'use client';

import Link from 'next/link';

import { useState, useTransition } from 'react';
import { CopyField } from '@/app/copy-field';
import { ROLE_HINTS, ROLE_LABELS, type Role } from '@/lib/roles';
import type { StaffMember } from '@/lib/staff';
import { hireAction, resetPasswordAction, setActiveAction } from './actions';
import { callAction } from '@/lib/call-action';

/**
 * The staff screen.
 *
 * Two things it must get right, and both are about a door that does not reopen:
 *
 *   1. The password is shown ONCE. Nothing stores it — the API keeps an argon2 hash and there is no
 *      screen that can print it again. So it does not appear in a toast that slides away while the
 *      owner is looking for a pen: it sits in a sheet he has to close himself, with a copy button.
 *
 *   2. Nobody is ever deleted, only switched off. A master is referenced by every order he touched and
 *      by his payroll; deleting the row would tear holes in finished history. «Отключить» closes the
 *      door — he cannot log in, he leaves the pickers — and leaves the history intact.
 */

const ROLES: Role[] = ['MASTER', 'ADMIN', 'OWNER'];

export function StaffList({ staff, viewerId }: { staff: StaffMember[]; viewerId: string | null }) {
  const [hiring, setHiring] = useState(false);
  // The single copy of a freshly minted password, and who it belongs to. Cleared when the sheet closes.
  const [minted, setMinted] = useState<{ name: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: '.8rem' }}>
        <button type="button" className="btn primary fixed" onClick={() => setHiring(true)}>
          ＋ Сотрудник
        </button>
      </div>

      <section className="card">
        <div className="card-b">
          {/* `wide`: four columns and two buttons do not fit a phone. Below 44em the table stops
              being a table and becomes one card per person — each cell labelled by its `data-l`. */}
          <table className="wide">
            <thead>
              <tr>
                <th>Имя</th>
                <th>Роль</th>
                <th>Телефон</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => (
                <StaffRow
                  key={m.id}
                  member={m}
                  isViewer={m.id === viewerId}
                  onMinted={setMinted}
                  onError={setError}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {hiring && (
        <HireSheet
          onClose={() => setHiring(false)}
          onHired={(name, password) => {
            setHiring(false);
            setMinted({ name, password });
          }}
        />
      )}

      {minted && <PasswordSheet name={minted.name} password={minted.password} onClose={() => setMinted(null)} />}
    </>
  );
}

function StaffRow({
  member,
  isViewer,
  onMinted,
  onError,
}: {
  member: StaffMember;
  isViewer: boolean;
  onMinted: (m: { name: string; password: string }) => void;
  onError: (e: string | null) => void;
}) {
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ error: string } | { password: string } | void>) =>
    start(async () => {
      onError(null);
      const res = await callAction(fn);
      if (res && 'error' in res) onError(res.error);
      else if (res && 'password' in res) onMinted({ name: member.name, password: res.password });
    });

  return (
    <tr style={member.active ? undefined : { opacity: 0.55 }}>
      <td>
        {/* Имя — дверь в карточку: сведения о человеке, навыки и отсутствия живут там, а не в строке. */}
        <Link href={`/staff/${member.id}`}>{member.name}</Link>
        {member.position && <span className="faint"> · {member.position}</span>}
        {!member.active && <span className="faint"> · отключён</span>}
      </td>
      <td data-l="Роль">
        <span className="pill draft">{ROLE_LABELS[member.role]}</span>
      </td>
      <td className="muted" data-l="Телефон">
        {member.phone}
      </td>
      <td className="right">
        <span className="row cellact">
          <button
            type="button"
            className="btn small fixed"
            disabled={pending || !member.active}
            onClick={() => run(() => resetPasswordAction(member.id))}
          >
            Сбросить пароль
          </button>
          {member.active ? (
            <button
              type="button"
              className="btn small danger fixed"
              disabled={pending || isViewer}
              // Себя отключить нельзя — и это не каприз экрана: обратной двери нет. API откажет тоже.
              title={isViewer ? 'Себя отключить нельзя — вы потеряете доступ' : undefined}
              onClick={() => run(() => setActiveAction(member.id, false))}
            >
              Отключить
            </button>
          ) : (
            <button
              type="button"
              className="btn small fixed"
              disabled={pending}
              onClick={() => run(() => setActiveAction(member.id, true))}
            >
              Включить
            </button>
          )}
        </span>
      </td>
    </tr>
  );
}

function HireSheet({
  onClose,
  onHired,
}: {
  onClose: () => void;
  onHired: (name: string, password: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('MASTER');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // The phone IS the login, so a typo here is a person who cannot sign in on his first day.
  const phoneOk = /^\+7\d{10}$/.test(phone.trim());
  const ready = name.trim() !== '' && phoneOk;

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await callAction(() => hireAction({ name: name.trim(), phone: phone.trim(), role }));
      if ('error' in res) setError(res.error);
      else onHired(name.trim(), res.password);
    });

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Новый сотрудник">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Новый сотрудник</h2>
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
            <label>
              Имя
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            <label>
              Телефон
              <input
                type="tel"
                placeholder="+79991234567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            {phone !== '' && !phoneOk && (
              <div className="faint" style={{ color: 'var(--danger-ink)' }}>
                Телефон в формате +79991234567 — по нему сотрудник входит в систему.
              </div>
            )}
          </div>

          <div className="sheet-s">
            <label>
              Роль
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            {/* Роль — это выбор прав. Никто не помнит таблицу доступов, поэтому она здесь. */}
            <div className="faint">{ROLE_HINTS[role]}</div>
            <div className="faint">Роль потом не поменять — только завести заново.</div>
          </div>
        </div>

        <div className="sheet-f">
          <span className="faint">Пароль система придумает сама и покажет один раз.</span>
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Заводим…' : 'Завести'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The one and only showing of the password. It is a sheet the owner has to dismiss himself, not a toast
 * that disappears while he hunts for a pen — because nothing, anywhere, can print this string again.
 */
function PasswordSheet({ name, password, onClose }: { name: string; password: string; onClose: () => void }) {
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Пароль сотрудника">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Пароль для «{name}»</h2>
        </div>
        <div className="sheet-b">
          <div className="banner ok" role="status">
            <span aria-hidden>✓</span>
            <span>
              <b>Запишите пароль сейчас.</b>
              Он показывается один раз и больше нигде не хранится. Если потеряется — нажмите «Сбросить
              пароль», система придумает новый.
            </span>
          </div>
          <CopyField value={password} label={`Пароль для ${name}`} />
        </div>
        <div className="sheet-f">
          <button type="button" className="btn primary fixed" onClick={onClose}>
            Записал
          </button>
        </div>
      </div>
    </div>
  );
}
