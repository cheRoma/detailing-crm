'use client';

import { useState } from 'react';
import { type BookingRequest, parseRequestNote } from '@/lib/booking-types';
import type { ClientRef, MasterRef, ServiceRef } from '@/lib/references';
import { type ConfirmTarget, type PostOption, Sheet } from './booking-sheet';
import { DAY_WINDOW } from './grid';
import { RequestsPanel } from './requests-panel';

/**
 * The incoming-requests inbox, lifted out of the day grid and into the calendar header so an admin
 * can reach it from EVERY view — not only the day grid. It used to live inside `BookingLayer`, which
 * the page renders solely for the day view with posts/masters present; a request filed while the
 * admin was on the week view (or on a posts-less day) was therefore invisible with no way to open it.
 * Requests are an org-level queue, not a property of one day's grid, so the entry point belongs here.
 *
 * Confirming a request reuses the same `Sheet` the day grid uses, so the confirm form is identical
 * wherever it is opened from.
 */
export function RequestsButton({
  posts,
  services,
  masters,
  date,
  count,
}: {
  posts: PostOption[];
  services: ServiceRef[];
  masters: MasterRef[];
  date: string;
  count: number;
}) {
  const [showRequests, setShowRequests] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);

  const openConfirm = (req: BookingRequest, client: ClientRef | null) => {
    const p = parseRequestNote(req.requestNote);
    setShowRequests(false);
    setConfirmTarget({
      id: req.id,
      client,
      vehicleId: req.vehicleId ?? null,
      name: p.name,
      phone: p.phone,
      note: req.requestNote ?? '',
      startsAt: req.startsAt,
      serviceIds: req.serviceIds,
    });
  };

  return (
    <>
      {/* Inked (primary) when work is waiting, so a fresh request cannot hide in a row of quiet
          outline buttons — the reason an admin missed it before. Plain outline when the queue is empty. */}
      <button
        type="button"
        className={`btn small ${count > 0 ? 'primary' : ''}`}
        onClick={() => setShowRequests(true)}
      >
        Заявки{count > 0 ? ` (${count})` : ''}
      </button>

      {showRequests && <RequestsPanel onConfirm={openConfirm} onClose={() => setShowRequests(false)} />}
      {confirmTarget && (
        <Sheet
          key={`confirm-${confirmTarget.id}`}
          posts={posts}
          services={services}
          masters={masters}
          date={date}
          // No default post: posts sort wash-first, so posts[0] would preselect a wash post and 400
          // every detailing request on confirm. Open blank; the admin picks a post of the right type.
          slot={{ minutes: DAY_WINDOW.openMin }}
          request={confirmTarget}
          onClose={() => setConfirmTarget(null)}
        />
      )}
    </>
  );
}
