import type { CalendarBooking } from '@/lib/booking-types';
import { isDimmed } from '@/lib/booking-types';
import { absenceMark } from '@/lib/master-hints';
import type { MasterRef } from '@/lib/references';

/** A master lane as the day grid needs it. `away` — absent today but still holding live bookings. */
export interface MasterLane {
  id: string;
  name: string;
  note?: string;
  away?: boolean;
  master: MasterRef;
}

const plural = (n: number): string => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'запись';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'записи';
  return 'записей';
};

/**
 * Active masters → columns of the masters day view (Slava, 23.11: «отменить рабочий день — пропадает
 * только на сегодня»).
 *
 * An absent master with NO live booking on the shown day has no column at all. An absent master who
 * still has bookings keeps the column — dimmed, with the count — because hiding it would hide the cards,
 * and a booking that silently vanishes from the grid is exactly the «тихая порча» this view guards
 * against. Live = not cancelled / no-show (`isDimmed`): a cancelled card is history, not work to move.
 *
 * `bookings` must be the shown day's bookings only (the day view loads exactly that).
 */
export function masterLanes(masters: MasterRef[], bookings: CalendarBooking[]): { lanes: MasterLane[]; hidden: number } {
  const live = new Map<string, number>();
  for (const b of bookings) {
    if (!b.master || isDimmed(b)) continue;
    live.set(b.master.id, (live.get(b.master.id) ?? 0) + 1);
  }

  const lanes: MasterLane[] = [];
  let hidden = 0;
  for (const m of masters) {
    if (!m.absence) {
      lanes.push({ id: m.id, name: m.name, master: m });
      continue;
    }
    const n = live.get(m.id) ?? 0;
    if (n === 0) {
      hidden += 1;
      continue;
    }
    lanes.push({
      id: m.id,
      name: m.name,
      master: m,
      away: true,
      note: `${absenceMark(m.absence)} · ${n} ${plural(n)} — перенесите`,
    });
  }
  return { lanes, hidden };
}
