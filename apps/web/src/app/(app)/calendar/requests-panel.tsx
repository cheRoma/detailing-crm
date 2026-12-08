'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { getClientAction } from '@/app/client-vehicle-actions';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { BookingRequest, parseRequestNote } from '@/lib/booking-types';
import type { ClientRef } from '@/lib/references';
import { formatShortMoment } from '@/lib/format';
import { changeBookingStatusAction, loadRequestsAction } from './booking-actions';
import { callAction, isActionFailure } from '@/lib/call-action';

/**
 * The incoming panel. The request notes (names/phones) are PII, so they are NOT part of the calendar
 * render — the panel fetches them itself when it opens. Each request either confirms into a real
 * booking (handed to the calendar's confirm sheet) or is rejected (CANCELLED); rejecting reloads the
 * list so the row drops out.
 */
export function RequestsPanel({
  onConfirm,
  onClose,
}: {
  onConfirm: (req: BookingRequest, client: ClientRef | null) => void;
  onClose: () => void;
}) {
  const [requests, setRequests] = useState<BookingRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const opening = useRef<BookingRequest | null>(null);

  useEffect(() => {
    let live = true;
    loadRequestsAction()
      .then((rows) => {
        if (live) setRequests(rows);
      })
      // Действие может БРОСИТЬ (веб не дозвонился до сервера): без этого панель вечно писала бы
      // «Загрузка…» и молчала.
      .catch(() => {
        if (live) setError('Не удалось загрузить заявки — закройте панель и откройте ещё раз.');
      });
    return () => {
      live = false;
      opening.current = null;
    };
  }, []);

  const confirm = (req: BookingRequest) => {
    const { clientId } = req;
    if (!clientId) return onConfirm(req, null);
    opening.current = req;
    setError(null);
    startTransition(async () => {
      const client = await callAction(() => getClientAction(clientId));
      if (opening.current !== req) return; // The inbox closed while the card was loading.
      if (!client || isActionFailure(client)) {
        setError('Не удалось загрузить клиента заявки. Нажмите «Подтвердить» ещё раз.');
        return;
      }
      onConfirm(req, client);
    });
  };

  const reject = (id: string) => {
    setError(null);
    setRejectingId(id);
    startTransition(async () => {
      const res = await callAction(() => changeBookingStatusAction(id, 'CANCELLED'));
      if (res?.error) setError(res.error);
      else {
        // drop the rejected row
        const rows = await callAction(() => loadRequestsAction());
        if (isActionFailure(rows)) setError(rows.error);
        else setRequests(rows);
      }
      setRejectingId(null);
    });
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>Входящие заявки</h2>
          <button className="btn small" type="button" onClick={onClose}>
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

          {requests === null ? (
            <p className="faint">Загрузка…</p>
          ) : requests.length === 0 ? (
            <p className="faint">Новых заявок нет.</p>
          ) : (
            requests.map((r) => {
              const p = parseRequestNote(r.requestNote);
              // A note is only structured when the form composed it («Имя: …»). A request typed into
              // the public site's free-text box, or filed before that form existed, parses to nothing —
              // and the row used to render as the single word «Без имени», with the client's actual
              // sentence thrown away. The admin was asked to confirm or reject a booking the screen
              // refused to describe. Whatever we have, we show.
              const structured = Boolean(p.name || p.phone || p.car || p.desiredServices || p.comment);
              const raw = (r.requestNote ?? '').trim();
              return (
                <div className="reqrow" key={r.id}>
                  <div className="reqrow-body">
                    <div>
                      <b>{p.name || 'Без имени'}</b>
                      {p.phone ? <span className="faint"> · {p.phone}</span> : ''}
                      {/* The slot the client picked is the one fact the admin needs BEFORE deciding,
                          and it rode along on the booking all this time without ever being drawn. */}
                      {r.startsAt && <span className="muted"> · просит на {formatShortMoment(r.startsAt)}</span>}
                    </div>
                    {p.car && <div className="muted">{p.car}</div>}
                    {p.desiredAt && <div className="muted">Желаемое время: {p.desiredAt}</div>}
                    {p.desiredServices && <div className="muted">Услуги: {p.desiredServices}</div>}
                    {p.comment && <div className="muted">{p.comment}</div>}
                    {!structured && raw && <pre className="reqnote">{raw}</pre>}
                  </div>
                  <div className="reqrow-actions">
                    <button className="btn small primary" type="button" disabled={pending} onClick={() => confirm(r)}>
                      Подтвердить
                    </button>
                    <button
                      className="btn small danger"
                      type="button"
                      disabled={pending}
                      onClick={() => reject(r.id)}
                    >
                      {pending && rejectingId === r.id ? '…' : 'Отклонить'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </SheetBackdrop>
  );
}
