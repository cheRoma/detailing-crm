import { monthBounds, monthDays } from './month';

/**
 * Границы месяца, а не «с 1 по 30». В январе, марте, мае, июле, августе, октябре и декабре есть
 * 31-е, и окно 1–30 молча выбросило бы заработанное в последний день. Семь раз в год, и каждый раз
 * это деньги, которых мастер не увидит.
 */
describe('monthBounds', () => {
  it('июль кончается 31-м, а не 30-м', () => {
    const { start, end } = monthBounds('2026-07');
    expect(start.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(end.toISOString()).toBe('2026-07-31T23:59:59.999Z');
  });

  it('февраль високосного года кончается 29-м', () => {
    const { end } = monthBounds('2028-02');
    expect(end.toISOString()).toBe('2028-02-29T23:59:59.999Z');
  });

  it('февраль обычного года кончается 28-м', () => {
    const { end } = monthBounds('2026-02');
    expect(end.toISOString()).toBe('2026-02-28T23:59:59.999Z');
  });

  it('декабрь не перетекает в следующий год', () => {
    const { end } = monthBounds('2026-12');
    expect(end.toISOString()).toBe('2026-12-31T23:59:59.999Z');
  });

  /**
   * Витрина и касса обязаны считать ОДНО окно. `PayoutService.close` и `parseRange` режут по
   * UTC-суткам (`T00:00:00.000Z` … `T23:59:59.999Z`) — этот тест держит `monthBounds` на том же
   * календаре. Разойдутся — и экран покажет одно, а выплатят другое, причём молча.
   */
  it('совпадает с окном, по которому закрывают свод и считают отчёт за период', () => {
    const { from, to } = monthDays('2026-07');
    expect(from).toBe('2026-07-01');
    expect(to).toBe('2026-07-31');

    // Ровно то, что построил бы parseRange(from, to).
    const { start, end } = monthBounds('2026-07');
    expect(start.toISOString()).toBe(new Date(`${from}T00:00:00.000Z`).toISOString());
    expect(end.toISOString()).toBe(new Date(`${to}T23:59:59.999Z`).toISOString());
  });

  it('последний день месяца отдаётся календарём и в monthDays', () => {
    expect(monthDays('2028-02').to).toBe('2028-02-29');
    expect(monthDays('2026-02').to).toBe('2026-02-28');
    expect(monthDays('2026-04').to).toBe('2026-04-30');
  });

  /**
   * Отказ обязан быть отказом, а не тихим «сентябрь 1970-го». `new Date('кто-то')` даёт Invalid Date,
   * а окно с NaN-границами отдаёт пустой отчёт — то есть экран уверенно скажет «заработал 0».
   * Ноль, которого не было, дороже ошибки: его не с чем сверить.
   */
  it.each(['2026-13', '2026-00', '26-07', '2026-7', '', 'июль'])('отвергает мусорный месяц: %p', (bad) => {
    expect(() => monthBounds(bad)).toThrow();
  });
});
