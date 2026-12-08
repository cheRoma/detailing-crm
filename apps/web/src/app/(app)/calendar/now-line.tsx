'use client';

import { useEffect, useState } from 'react';
import { formatMinutes, moscowMinutes, moscowToday } from '@/lib/format';
import { GridWindow, ROW_H, isOpen, rowsOf, topOf } from './grid';

/**
 * Where the studio is in its day.
 *
 * The grid drew every hour identically, so «what is happening RIGHT NOW» — the one question an admin
 * standing on the floor actually has — had to be answered by reading the axis and doing arithmetic.
 *
 * It is INK, not the usual red. Red is `--danger` here and it already means something («this one owes
 * money»); spending it on the clock would be the same mistake as the blue that used to mean both
 * «interactive» and «confirmed» — a colour that says two things says neither. Ink is the strongest
 * neutral in a near-monochrome tool: it reads as a ruler, not as an alarm, and it inverts cleanly into
 * the dark theme.
 *
 * Client-side and mounted-only on purpose: "now" on the server is not "now" in the admin's browser, so
 * rendering it during SSR would both hydrate-mismatch and then sit frozen at the moment the page was
 * built. It renders nothing until it knows the real time, and re-reads it every minute.
 */
export function NowLine({ date, columns, win }: { date: string; columns: number; win: GridWindow }) {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    const read = () => {
      // Only today has a "now" on it. Recomputed on every tick, not once: a calendar left open
      // overnight would otherwise keep drawing yesterday's line on yesterday's day.
      if (moscowToday() !== date) return setMinutes(null);
      setMinutes(moscowMinutes(new Date().toISOString()));
    };
    read();
    // A minute is ~1.5px on this grid; anything finer would repaint for nothing.
    const timer = setInterval(read, 60_000);
    return () => clearInterval(timer);
  }, [date]);

  // Before closing time and after opening time, or not at all: a line clamped to the edge of the grid
  // would point at a time that is not the time.
  if (minutes === null || !isOpen(minutes, win)) return null;

  const top = topOf(minutes, win);
  const height = `${rowsOf(win) * ROW_H}px`;
  return (
    <>
      {/* The clock lives in the gutter, where the hours already are. */}
      <div className="calnow-t" style={{ gridRow: 2, gridColumn: 1, height }}>
        <span className="calnow-b tnum" style={{ top: `${top}px` }}>
          {formatMinutes(minutes)}
        </span>
      </div>
      {/* The line crosses every post: the question is about the studio, not about one bay. It never
          takes a click — the empty slot underneath stays bookable straight through it. */}
      <div
        className="calnow"
        style={{ gridRow: 2, gridColumn: `2 / span ${columns}`, height }}
        aria-hidden
      >
        <span className="calnow-l" style={{ top: `${top}px` }} />
      </div>
    </>
  );
}
