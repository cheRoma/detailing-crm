import { CalendarBooking } from '@/lib/bookings';
import { GridWindow, ROW_H, SLOT_MIN, rowsOf } from './grid';
import { NowLine } from './now-line';
import { BookingCard } from './booking-card';
import { MasterHead } from './master-head';
import type { MasterRef } from '@/lib/references';

/** One vertical lane of the day grid. In the posts view it's a post; in the masters view, a master. */
export interface CalColumn {
  id: string;
  name: string;
  kind?: 'WASH' | 'DETAILING';
  /**
   * Вторая строка в шапке колонки: у поста это его тип, у мастера — «отпуск до 07.08». Ровно то, ради
   * чего отсутствия и просили: ставя человека на работу, ВИДЕТЬ, что его не будет, — а не открывать
   * ради этого панель, про которую надо сначала вспомнить.
   */
  note?: string;
  /** Absent today but still holding bookings: the lane stays (its cards must not vanish), dimmed. */
  away?: boolean;
  /** Masters view only: makes the header a button with the day-off menu (`masterMenu`). */
  master?: MasterRef;
}

/** Which column a booking belongs to in the current mode; null → not shown in this column set. */
export type ColumnKeyOf = (b: CalendarBooking) => string | null;

export function DayGrid({
  columns,
  keyOf,
  bookings,
  date,
  interactive,
  slotAttr,
  win,
  masterMenu = false,
}: {
  columns: CalColumn[];
  keyOf: ColumnKeyOf;
  bookings: CalendarBooking[];
  date: string;
  interactive: boolean;
  slotAttr: 'post' | 'master'; // which data-* attribute the slot buttons carry
  /** The day's hours (`windowFor`): every row, card and the now-line are drawn on this one ruler. */
  win: GridWindow;
  /** OWNER/ADMIN in the masters day view: the master's name opens «Выходной / Отметить отсутствие». */
  masterMenu?: boolean;
}) {
  const rows = rowsOf(win);
  const byCol = new Map<string, CalendarBooking[]>();
  for (const b of bookings) {
    const k = keyOf(b);
    if (k == null) continue;
    const arr = byCol.get(k);
    if (arr) arr.push(b);
    else byCol.set(k, [b]);
  }

  return (
    // EVERY cell is placed explicitly, and that is not fussiness. The now-line is an overlay: it has to
    // sit IN row 2, on top of the columns. A definite-position item is placed before the auto-flow
    // runs, so with auto-placed columns the line claimed row 2 for itself and shoved the whole calendar
    // down into row 3 — a 1232px empty band with the grid hanging below it. Definite everywhere, and
    // the items simply overlap, which is what an overlay is.
    <div className="calgrid" style={{ gridTemplateColumns: `4rem repeat(${columns.length}, minmax(9rem, 1fr))` }}>
      {/* header row */}
      <div className="calcorner" style={{ gridRow: 1, gridColumn: 1 }} />
      {columns.map((col, i) => (
        <div key={col.id} className={col.away ? 'calposth away' : 'calposth'} style={{ gridRow: 1, gridColumn: i + 2 }}>
          {masterMenu && col.master ? <MasterHead master={col.master} date={date} /> : col.name}
          {col.kind && <span className="faint" style={{ display: 'block', fontSize: '11px' }}>{col.kind === 'WASH' ? 'Мойка' : 'Детейлинг'}</span>}
          {/* `muted`, а не `faint`: это не подпись к названию, а сообщение о человеке. */}
          {col.note && <span className="muted" style={{ display: 'block', fontSize: '11px' }}>{col.note}</span>}
        </div>
      ))}

      {/* time axis */}
      <div className="calaxis" style={{ gridRow: 2, gridColumn: 1, height: `${rows * ROW_H}px` }}>
        {Array.from({ length: rows + 1 }, (_, i) => (
          <div key={i} className="caltick" style={{ top: `${i * ROW_H}px` }}>
            {i % 2 === 0 ? label(win.openMin + i * SLOT_MIN) : ''}
          </div>
        ))}
      </div>

      {/* one positioned column per lane */}
      {columns.map((col, ci) => (
        <div
          key={col.id}
          className={col.away ? 'calcol away' : 'calcol'}
          data-col-id={col.id}
          style={{ gridRow: 2, gridColumn: ci + 2, height: `${rows * ROW_H}px` }}
        >
          {Array.from({ length: rows }, (_, i) => {
            const min = win.openMin + i * SLOT_MIN;
            return interactive ? (
              <button
                key={i}
                type="button"
                className="calslot live"
                style={{ top: `${i * ROW_H}px`, height: `${ROW_H}px` }}
                {...{ [`data-${slotAttr}-id`]: col.id }}
                data-start-min={min}
                aria-label={`Записать на ${label(min)}, ${col.name}`}
              />
            ) : (
              <div key={i} className="calslot" style={{ top: `${i * ROW_H}px`, height: `${ROW_H}px` }} />
            );
          })}
          {(byCol.get(col.id) ?? []).map((b) => (
            <BookingCard key={b.id} booking={b} interactive={interactive} win={win} />
          ))}
        </div>
      ))}

      {/* Last, so it lays over the cards: the time is true regardless of what is booked across it. */}
      <NowLine date={date} columns={columns.length} win={win} />
    </div>
  );
}

// --- helpers -------------------------------------------------------------------------------------

function label(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
