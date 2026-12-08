// apps/api/src/bookings/online-masters.spec.ts
import { freeMastersOn, onlineFreeStarts, pickMaster, type OnlineMaster } from './online-masters';

// 24 ноября 2026, Москва (UTC+3): 10:00 = 07:00Z, 21:00 = 18:00Z.
const open = new Date('2026-11-24T07:00:00.000Z');
const close = new Date('2026-11-24T18:00:00.000Z');
const past = new Date('2026-11-24T00:00:00.000Z');
const at = (hhmm: string) => new Date(`2026-11-24T${String(Number(hhmm.slice(0, 2)) - 3).padStart(2, '0')}:${hhmm.slice(3)}:00.000Z`);
const iv = (a: string, b: string) => ({ startsAt: at(a), endsAt: at(b) });
const hh = (d: Date) => `${String(d.getUTCHours() + 3).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
const DAY = '2026-11-24';

const andrey = (busy = [iv('10:00', '11:00'), iv('12:00', '14:00'), iv('14:00', '15:30'), iv('15:30', '16:00'), iv('16:00', '18:00'), iv('18:00', '19:00')]): OnlineMaster => ({
  id: 'a',
  name: 'Андрей',
  busy,
  absentDays: new Set(),
});

describe('freeMastersOn', () => {
  it('мастер со своей записью на отрезке не свободен; касание — не пересечение', () => {
    const m = andrey();
    expect(freeMastersOn([m], at('16:30'), at('18:30'), DAY)).toEqual([]);
    expect(freeMastersOn([m], at('11:00'), at('12:00'), DAY).map((x) => x.id)).toEqual(['a']);
  });

  it('отсутствие на день убирает мастера целиком', () => {
    const m: OnlineMaster = { id: 'e', name: 'Евгений', busy: [], absentDays: new Set([DAY]) };
    expect(freeMastersOn([m], at('10:00'), at('11:00'), DAY)).toEqual([]);
    expect(freeMastersOn([m], at('10:00'), at('11:00'), '2026-11-25').map((x) => x.id)).toEqual(['e']);
  });
});

describe('onlineFreeStarts', () => {
  it('случай 24.11: второй пост свободен, но мыть некому — двухчасовая мойка только в 19:00', () => {
    const starts = onlineFreeStarts({
      capacity: 2,
      busy: andrey().busy, // те же записи держат пул мойки
      durationMin: 120,
      dayOpenUtc: open,
      dayCloseUtc: close,
      notBefore: past,
      masters: [andrey()],
      day: DAY,
    });
    expect(starts.map(hh)).toEqual(['19:00']);
  });

  it('часовая услуга получает ровно окно 11:00 и вечер после 19:00', () => {
    const starts = onlineFreeStarts({
      capacity: 2,
      busy: andrey().busy,
      durationMin: 60,
      dayOpenUtc: open,
      dayCloseUtc: close,
      notBefore: past,
      masters: [andrey()],
      day: DAY,
    });
    expect(starts.map(hh)).toEqual(['11:00', '19:00', '19:30', '20:00']);
  });

  it('мастер свободен, а пул полон — времени нет (оба условия)', () => {
    const starts = onlineFreeStarts({
      capacity: 1,
      busy: [iv('10:00', '21:00')], // чужая бронь без мастера держит единственный пост
      durationMin: 60,
      dayOpenUtc: open,
      dayCloseUtc: close,
      notBefore: past,
      masters: [andrey([])],
      day: DAY,
    });
    expect(starts).toEqual([]);
  });

  it('без мастеров времени нет', () => {
    expect(
      onlineFreeStarts({ capacity: 2, busy: [], durationMin: 60, dayOpenUtc: open, dayCloseUtc: close, notBefore: past, masters: [], day: DAY }),
    ).toEqual([]);
  });
});

describe('pickMaster', () => {
  it('из свободных — наименее занятый в этот день, при равенстве по имени', () => {
    const busyOne: OnlineMaster = { id: 'b', name: 'Борис', busy: [iv('10:00', '13:00')], absentDays: new Set() };
    const lightOne: OnlineMaster = { id: 'v', name: 'Виктор', busy: [iv('10:00', '11:00')], absentDays: new Set() };
    expect(pickMaster([busyOne, lightOne], at('15:00'), at('16:00'), DAY, open, close)?.id).toBe('v');

    const tieA: OnlineMaster = { id: 'z', name: 'Яков', busy: [], absentDays: new Set() };
    const tieB: OnlineMaster = { id: 'y', name: 'Антон', busy: [], absentDays: new Set() };
    expect(pickMaster([tieA, tieB], at('15:00'), at('16:00'), DAY, open, close)?.id).toBe('y');
  });

  it('занятых не выбирает; никого — null', () => {
    expect(pickMaster([andrey()], at('16:30'), at('17:30'), DAY, open, close)).toBeNull();
  });
});
