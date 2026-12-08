'use client';

import { useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { callAction, isActionFailure } from '@/lib/call-action';
import { absenceMark } from '@/lib/master-hints';
import type { MasterRef } from '@/lib/references';
import { addAbsenceAction, removeAbsenceAction } from './absence-actions';
import { AbsencesPanel } from './absences-panel';

/** «2026-11-23» → «23.11». */
const humanDay = (iso: string): string => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('.');

/**
 * The master's name in the day grid header, as a button (Slava, 23.11: in YClients he clicks the master
 * in the calendar header and «отменяет рабочий день»). The menu is a door to the SAME `/absences`
 * routes the «Отсутствия» panel uses — no second mechanism: «Выходной» is one click, anything longer
 * opens that panel for this one master.
 *
 * Removing removes the WHOLE mark: splitting a vacation around one returned day is rare and belongs to
 * the panel, where the dates are visible. *
 * Both sheets are PORTALLED to <body>. The button lives in `.calposth`, which is `position: sticky`, and
 * sticky makes its own stacking context: a fixed backdrop born inside it is painted INSIDE that cell's
 * layer, so the later headers and booking cards draw over it (Slava's video 24.11: the scrim dimmed one
 * column, the second button was hidden under the grid).
 */
export function MasterHead({ master, date }: { master: MasterRef; date: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /** Lock for the duration of the write. A ref, not state: it must hold within the same tick as the click. */
  const inFlight = useRef(false);
  const a = master.absence ?? null;

  const run = (write: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    startTransition(async () => {
      try {
        const res = await callAction(write);
        if (isActionFailure(res)) setError(res.error);
        else {
          setOpen(false);
          router.refresh();
        }
      } finally {
        inFlight.current = false;
      }
    });
  };

  const removeLabel = !a
    ? ''
    : a.kind === 'DAY_OFF' && a.startsOn.slice(0, 10) === a.endsOn.slice(0, 10)
      ? 'Вернуть рабочий день'
      : `Снять отметку (${absenceMark(a)}, с ${humanDay(a.startsOn)})`;

  return (
    <>
      <button
        type="button"
        className="calhead-btn"
        aria-haspopup="dialog"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {master.name}
      </button>

      {open &&
        createPortal(
          <SheetBackdrop onClose={() => setOpen(false)} label={`Мастер ${master.name}`}>
            <div className="sheet sheet-narrow">
              <div className="sheet-h">
                <h2>{master.name}</h2>
                <button className="btn small" type="button" onClick={() => setOpen(false)}>
                  Закрыть
                </button>
              </div>
              <div className="sheet-b">
                <p className="faint" style={{ marginTop: 0 }}>
                  {a ? `${humanDay(date)}: ${absenceMark(a)}.` : `${humanDay(date)}: на месте.`}
                </p>
                {error && (
                  <div className="banner err" role="alert">
                    <span aria-hidden>✕</span>
                    <span>{error}</span>
                  </div>
                )}
                <div className="master-head-actions">
                  {a ? (
                    <button className="btn" type="button" disabled={pending} onClick={() => run(() => removeAbsenceAction(a.id))}>
                      {pending ? '…' : removeLabel}
                    </button>
                  ) : (
                    <>
                      <button
                        className="btn primary"
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          run(() => addAbsenceAction({ userId: master.id, kind: 'DAY_OFF', startsOn: date, endsOn: date }))
                        }
                      >
                        {pending ? '…' : `Выходной на ${humanDay(date)}`}
                      </button>
                      <button
                        className="btn"
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          setOpen(false);
                          setPanel(true);
                        }}
                      >
                        Отметить отсутствие…
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </SheetBackdrop>,
          document.body,
        )}

      {panel &&
        createPortal(<AbsencesPanel masters={[master]} date={date} onClose={() => setPanel(false)} />, document.body)}
    </>
  );
}
