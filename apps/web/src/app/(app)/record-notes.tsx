'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { callAction } from '@/lib/call-action';
import { carName } from '@/lib/vehicle';
import { savePermanentNote } from './record-note-actions';

type Save = (text: string) => Promise<{ comment: string } | { error: string }>;

function NoteRow({ label, subject, value, hint, save, unavailable }: {
  label: string; subject?: string; value: string; hint: string; save?: Save; unavailable?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const toggle = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;

  function submit() {
    if (!save || draft === null || pending) return;
    setError('');
    start(async () => {
      const result = await callAction(() => save(draft));
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setConfirmed(result.comment);
      // The reply confirms the submitted text only. Keep anything typed while it was in flight.
      setDraft(current => current === draft ? null : current);
    });
  }

  return (
    <div className="record-note" role="group" aria-label={label}
      data-unsaved={pending || (editing && draft !== value)}>
      <div className="record-note-head">
        <strong>{label}{subject && ` · ${subject}`}</strong>
        {save && !editing && <button className="btn small" type="button" ref={toggle}
          aria-label={`${value ? 'Изменить' : 'Добавить'}: ${label}`}
          onClick={() => { setError(''); setConfirmed(null); setDraft(value); }}>
          {value ? 'Изменить' : 'Добавить'}
        </button>}
      </div>
      {editing ? <>
        <textarea rows={2} maxLength={500} aria-label={label} autoFocus value={draft}
          onChange={event => setDraft(event.target.value)} />
        <small className="faint">{hint}</small>
        {error && <p className="danger-text" role="alert">{error}</p>}
        <div className="row">
          <button type="button" className="btn small primary" disabled={pending} onClick={submit}>
            {pending ? 'Сохраняю…' : 'Сохранить заметку'}
          </button>
          <button type="button" className="btn small" disabled={pending}
            onClick={() => { setDraft(null); requestAnimationFrame(() => toggle.current?.focus()); }}>Отмена</button>
        </div>
      </> : <>
        <p className={value ? 'record-note-text' : 'faint'}>{value || unavailable || 'Пока пусто'}</p>
        {confirmed !== null && confirmed === value && <small className="faint" role="status">Сохранено</small>}
      </>}
    </div>
  );
}

export function RecordNotes({ vehicle, client, visit, saveVisitAction, editPermanent, vehicleBusy, children }: {
  vehicle: { id: string; make: string; model: string | null; notes?: string | null } | null;
  client: { id: string; name: string; notes?: string | null } | null;
  visit: string | null; saveVisitAction: Save; editPermanent: boolean; vehicleBusy?: boolean; children?: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const unsaved = () => section.current?.querySelector('[data-unsaved=true]');
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!unsaved()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (unsaved() && (event.target as Element).closest('a[href]') &&
        !window.confirm('Заметка не сохранена. Уйти со страницы?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onLink, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onLink, true);
    };
  }, []);

  return (
    <section className="card record-notes" aria-label="Заметки" ref={section}>
      <div className="card-h"><h2>Заметки</h2></div>
      <div data-vehicle-note inert={vehicleBusy}>
        <NoteRow key={`car:${vehicle?.id}`} label="О машине" subject={vehicle ? carName(vehicle) : undefined}
          value={vehicle?.notes ?? ''} hint="Для всех визитов этой машины."
          unavailable={!vehicle ? 'Машина не указана' : undefined}
          save={editPermanent && vehicle ? text => savePermanentNote('vehicle', vehicle.id, text) : undefined} />
      </div>
      <NoteRow key={`client:${client?.id}`} label="О клиенте" subject={client?.name}
        value={client?.notes ?? ''} hint="Для всех визитов этого клиента."
        unavailable={!client ? 'Клиент не указан' : undefined}
        save={editPermanent && client ? text => savePermanentNote('client', client.id, text) : undefined} />
      <NoteRow label="К этому визиту" value={visit ?? ''} hint="Только для этой записи или заказа без записи." save={saveVisitAction} />
      {children}
    </section>
  );
}
