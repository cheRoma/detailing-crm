'use client';

import { useEffect, useState } from 'react';

/**
 * A one-shot «сохранено» banner, carried in by a `?saved=` redirect.
 *
 * The parameter is dropped from the address as soon as the banner is on screen, so a reload does not
 * replay it, and the next action on the page (a payment, a status change) re-renders the card without
 * it — a banner saying «скидка применена» next to a payment just taken would be about the wrong click.
 */
export function SavedNotice({ text }: { text: string }) {
  const [shown] = useState(text);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('saved')) return;
    url.searchParams.delete('saved');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  return (
    <div className="banner ok" role="status">
      <span aria-hidden>✓</span>
      <span>{shown}</span>
    </div>
  );
}
