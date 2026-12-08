'use client';

import { useEffect } from 'react';

/**
 * Brings the «you are here» chip of a horizontal strip into view.
 *
 * On a phone the filter bar and the manual's contents stop wrapping and start scrolling, which buys
 * back the rows they were eating — and costs this: the item you are ON can start off-screen. Filter the
 * orders by «Выдан» and the chip that says so is the last of five, past the right edge; open the money
 * page of the manual and its entry is eighth of ten. The strip would then show a bar with nothing lit
 * on it, which is worse than the wrap it replaced: the screen would be hiding the answer to «what am I
 * looking at».
 *
 * Renders nothing. It is an effect with a DOM address, and it is a component only because effects need
 * to live in one.
 *
 * `active` is not read — it is the DEPENDENCY. A chip change is a new URL and a re-rendered server
 * component, but this client component is never unmounted, so without a dep that changes with the
 * selection the effect would run once, on the first paint, and never again.
 */
export function StripScroll({ selector, active }: { selector: string; active: string }) {
  useEffect(() => {
    document
      .querySelector(selector)
      ?.querySelector('[aria-current="page"]')
      // `block: 'nearest'` so bringing a chip into view sideways never scrolls the PAGE vertically —
      // the reader is mid-manual and the ground must not move under them.
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [selector, active]);

  return null;
}
