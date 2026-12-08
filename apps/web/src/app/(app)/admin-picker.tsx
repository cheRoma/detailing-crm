'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { callAction } from '@/lib/call-action';
import type { AdminRef, AdminShift } from '@/lib/admin-shifts';

type Props = {
  label: string;
  empty: string;
  current: AdminRef | null;
  admins: AdminRef[];
};

/** An untouched field lets the API resolve the shift inside the intake transaction. */
export function IntakeAdminPicker({ shift, today, choice, onPick, disabled }: {
  shift: AdminShift;
  today: string;
  choice: string | undefined;
  onPick: (value: string | undefined) => void;
  disabled: boolean;
}) {
  const id = useId();
  const duty = shift.day === today && shift.admins.find((admin) => admin.id === shift.adminId);
  const suggested = duty || (shift.admins.length === 1 ? shift.admins[0] : null);
  return (
    <div>
      <label htmlFor={id}>Ответственный администратор</label>
      <select id={id} value={choice ?? ''} disabled={disabled} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">{suggested ? `Автоматически: ${suggested.name}` : 'По смене в момент приёмки'}</option>
        {shift.admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.name}</option>)}
      </select>
    </div>
  );
}

export function AdminPicker({ label, empty, current, admins, disabled, onPick }: Props & {
  disabled?: boolean;
  onPick?: (id: string | null) => void;
}) {
  const id = useId();
  if (!onPick) return <p>{label}: <strong>{current?.name ?? empty}</strong></p>;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={current?.id ?? ''} disabled={disabled}
        onChange={(e) => onPick(e.target.value || null)}>
        <option value="">{empty}</option>
        {current && !admins.some((a) => a.id === current.id) && (
          <option value={current.id} disabled>{current.name}</option>
        )}
        {admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.name}</option>)}
      </select>
    </div>
  );
}

/** For server-rendered pages. In the booking sheet the picker shares the order block's pending state. */
export function SavedAdminPicker({ saveAction, notice, ...props }: Props & {
  saveAction?: (id: string | null) => Promise<{ error: string } | void>;
  notice: string;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ error: string } | { ok: string } | null>(null);
  const router = useRouter();
  function pick(id: string | null) {
    if (!saveAction) return;
    setMessage(null);
    start(async () => {
      const result = await callAction(() => saveAction(id));
      setMessage(result?.error ? result : { ok: notice });
      if (result?.error) router.refresh();
    });
  }
  return (
    <>
      <AdminPicker {...props} disabled={pending} onPick={saveAction ? pick : undefined} />
      {message && ('error' in message
        ? <span role="alert" className="danger-text">{message.error}</span>
        : <span role="status" className="faint">{message.ok}</span>)}
    </>
  );
}
