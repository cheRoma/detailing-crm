import { CLOSE_MIN, freeStarts, OPEN_MIN, peakOverlap, peakOverlapAt, SLOT_MIN } from './availability';

// 12 июля 2026, Москва (UTC+3): local 08:00 = 05:00Z, local 22:00 = 19:00Z.
const openUtc = new Date('2026-07-12T05:00:00.000Z');
const closeUtc = new Date('2026-07-12T19:00:00.000Z');
const iso = (d: Date) => d.toISOString();
const past = new Date('2026-07-12T00:00:00.000Z'); // раньше открытия — ничего не отсекает

describe('freeStarts', () => {
  it('studio hours are the grid the calendar draws', () => {
    expect(OPEN_MIN).toBe(10 * 60);
    expect(CLOSE_MIN).toBe(21 * 60);
    expect(SLOT_MIN).toBe(30);
  });

  it('walks the day in 30-minute steps while the service still fits before closing', () => {
    const starts = freeStarts({
      capacity: 1,
      busy: [],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    expect(iso(starts[0])).toBe('2026-07-12T05:00:00.000Z'); // 08:00 местного
    // Последний старт — тот, после которого час работы ровно упирается в 22:00, т.е. 21:00 местного.
    expect(iso(starts[starts.length - 1])).toBe('2026-07-12T18:00:00.000Z');
    expect(starts).toHaveLength(27); // 08:00…21:00 с шагом 30 мин
  });

  it('a service that cannot finish before closing has no slot at all', () => {
    const starts = freeStarts({
      capacity: 1,
      busy: [],
      durationMin: 15 * 60, // 15 часов в 14-часовой день не влезут
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    expect(starts).toEqual([]);
  });

  it('a busy post of capacity 1 hides only the overlapping starts', () => {
    const starts = freeStarts({
      capacity: 1,
      busy: [
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
      ],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    const got = starts.map(iso);
    expect(got).toContain('2026-07-12T05:00:00.000Z'); // 08:00 — заканчивается ровно к 09:00, касание не пересечение
    expect(got).not.toContain('2026-07-12T05:30:00.000Z'); // 08:30 наезжает на занятое
    expect(got).not.toContain('2026-07-12T06:30:00.000Z'); // 09:30 наезжает на занятое
    expect(got).toContain('2026-07-12T07:00:00.000Z'); // 10:00 — сразу после
  });

  it("a second post's capacity keeps the slot open", () => {
    const starts = freeStarts({
      capacity: 2,
      busy: [
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
      ],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    expect(starts.map(iso)).toContain('2026-07-12T06:00:00.000Z'); // 1 overlap < capacity 2 — второй пост держит слот
  });

  it('two overlapping bookings fill a capacity of two, one does not', () => {
    const starts = freeStarts({
      capacity: 2,
      busy: [
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
      ],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    const got = starts.map(iso);
    expect(got).not.toContain('2026-07-12T06:00:00.000Z'); // 2 наложения = потолок 2 исчерпан
    expect(got).not.toContain('2026-07-12T06:30:00.000Z'); // всё ещё оба заняты
    expect(got).toContain('2026-07-12T07:00:00.000Z'); // сразу после — оба свободны
    expect(got).toContain('2026-07-12T05:00:00.000Z'); // 08:00 — заканчивается ровно к 09:00, касание не пересечение
  });

  it('past starts are not offered', () => {
    const starts = freeStarts({
      capacity: 1,
      busy: [],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: new Date('2026-07-12T09:15:00.000Z'), // 12:15 местного
    });
    expect(iso(starts[0])).toBe('2026-07-12T09:30:00.000Z'); // первый старт строго после «сейчас»
  });

  it('two staggered back-to-back bookings do NOT fill a capacity of two (peak, not overlap count)', () => {
    // Мойка 09:00–09:30 и 09:30–10:00 (local) — стык, не пересечение: их пик одновременности = 1.
    // Кандидат 09:00–10:00 (local, 06:00Z→07:00Z) накрывает границу 09:30 и оба занятых интервала.
    // Старый счёт «сколько наложилось на окно» дал бы 2 = потолок → ложный отказ; пик = 1 < 2 → слот открыт.
    const starts = freeStarts({
      capacity: 2,
      busy: [
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T06:30:00.000Z') },
        { startsAt: new Date('2026-07-12T06:30:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
      ],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    expect(starts.map(iso)).toContain('2026-07-12T06:00:00.000Z'); // окно 09:00–10:00 накрывает границу 09:30
  });

  it('two genuinely concurrent bookings DO fill a capacity of two', () => {
    // Оба занятых интервала пересекаются друг с другом и с кандидатом → пик = 2 = потолок → слот закрыт.
    const starts = freeStarts({
      capacity: 2,
      busy: [
        { startsAt: new Date('2026-07-12T06:00:00.000Z'), endsAt: new Date('2026-07-12T07:00:00.000Z') },
        { startsAt: new Date('2026-07-12T06:15:00.000Z'), endsAt: new Date('2026-07-12T07:15:00.000Z') },
      ],
      durationMin: 60,
      dayOpenUtc: openUtc,
      dayCloseUtc: closeUtc,
      notBefore: past,
    });
    expect(starts.map(iso)).not.toContain('2026-07-12T06:30:00.000Z'); // окно 09:30–10:30 видит оба сразу → пик 2
  });
});

describe('peakOverlap', () => {
  const win = (from: string, to: string) => ({
    startsAt: new Date(`2026-07-12T${from}:00.000Z`),
    endsAt: new Date(`2026-07-12T${to}:00.000Z`),
  });
  const start = new Date('2026-07-12T06:00:00.000Z');
  const end = new Date('2026-07-12T07:00:00.000Z');

  it('empty set → 0', () => {
    expect(peakOverlap([], start, end)).toBe(0);
  });

  it('two staggered back-to-back intervals → 1 (they never share an instant)', () => {
    expect(peakOverlap([win('06:00', '06:30'), win('06:30', '07:00')], start, end)).toBe(1);
  });

  it('two overlapping intervals → 2', () => {
    expect(peakOverlap([win('06:00', '06:45'), win('06:15', '07:00')], start, end)).toBe(2);
  });

  it('touch-not-overlap: an interval ending at t and one starting at t → 1', () => {
    expect(peakOverlap([win('06:00', '06:20'), win('06:20', '06:40')], start, end)).toBe(1);
  });

  it('clamps to the window: parts outside [start,end) do not raise the peak', () => {
    // Один длинный интервал целиком накрывает окно, второй лежит только ДО окна (касается start).
    // За окном пик был бы 2, внутри окна — 1.
    expect(peakOverlap([win('05:00', '08:00'), win('05:00', '06:00')], start, end)).toBe(1);
  });
});

describe('peakOverlapAt', () => {
  const t = (hhmm: string) => new Date(`2026-07-12T${hhmm}:00.000Z`);
  const win = (from: string, to: string) => ({ startsAt: t(from), endsAt: t(to) });

  it('empty set → peak 0, no instant', () => {
    expect(peakOverlapAt([], t('06:00'), t('07:00'))).toEqual({ peak: 0, at: null });
  });

  it('names the FIRST instant the peak is reached, not a later repeat of it', () => {
    const r = peakOverlapAt(
      [win('06:00', '07:00'), win('06:30', '07:00'), win('08:00', '09:00'), win('08:00', '09:00')],
      t('05:00'),
      t('10:00'),
    );
    expect(r).toEqual({ peak: 2, at: t('06:30') });
  });

  it('back-to-back: the peak of 1 is at the first start, the touch does not raise it', () => {
    expect(peakOverlapAt([win('10:00', '11:00'), win('11:00', '12:00')], t('09:00'), t('13:00'))).toEqual({
      peak: 1,
      at: t('10:00'),
    });
  });

  it('a peak made of intervals already running at the window start is reported at the start', () => {
    expect(peakOverlapAt([win('05:00', '08:00'), win('05:30', '08:00')], t('06:00'), t('09:00'))).toEqual({
      peak: 2,
      at: t('06:00'),
    });
  });
});
