'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Escape closes the drawer.
 *
 * A panel that can only be dismissed by aiming at a 28px ✕ is a panel that gets left open, and an open
 * drawer covers a third of the list underneath it. Every reference tool in this class closes on Escape
 * because the hands are already on the keyboard — the admin got here by typing a name.
 *
 * `scroll: false` on the way out, or the list jumps to the top and the admin loses the row they were
 * on — which is the exact cost the drawer exists to avoid.
 */
export function DrawerKeys({ closeHref }: { closeHref: string }) {
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') router.push(closeHref, { scroll: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, closeHref]);

  return null;
}
