import { carLabel, dateTime, dayLabel, hhmm, rows, zonedDay } from './dialog-format';

describe('dialog formatters', () => {
  describe('zonedDay / dayLabel — на границе суток', () => {
    it('называет сегодняшний и завтрашний локальный день словами, остальные — датой', () => {
      const now = new Date('2027-03-15T09:00:00.000Z'); // 12:00 МСК, середина дня — простой случай
      expect(dayLabel('2027-03-15', now)).toBe('Сегодня');
      expect(dayLabel('2027-03-16', now)).toBe('Завтра');
      expect(dayLabel('2027-03-17', now)).toBe('17 марта');
    });

    it('«сегодня» считает в зоне студии, а не в UTC', () => {
      // 00:30 МСК 15 марта — в UTC ещё 14-е. Наивный toISOString().slice(0,10) назвал бы «сегодня»
      // 14 марта: каждую ночь по три часа кнопка «Сегодня» стояла бы не на том дне, молча.
      const midnightish = new Date('2027-03-14T21:30:00.000Z');
      expect(midnightish.toISOString().slice(0, 10)).toBe('2027-03-14'); // так соврал бы UTC
      expect(zonedDay(midnightish)).toBe('2027-03-15'); // а в Москве уже 15-е

      expect(dayLabel('2027-03-15', midnightish)).toBe('Сегодня');
      expect(dayLabel('2027-03-16', midnightish)).toBe('Завтра');
      expect(dayLabel('2027-03-14', midnightish)).toBe('14 марта'); // вчерашний день — просто дата
    });

    it('на другом краю суток — 23:30 МСК — «сегодня» ещё сегодня', () => {
      const lateEvening = new Date('2027-03-15T20:30:00.000Z'); // 23:30 МСК 15 марта
      expect(dayLabel('2027-03-15', lateEvening)).toBe('Сегодня');
      expect(dayLabel('2027-03-16', lateEvening)).toBe('Завтра');
    });

    it('дату печатает как есть, не сдвигая локальный день зоной', () => {
      const now = new Date('2027-03-01T09:00:00.000Z');
      // «2027-03-15» — уже локальная дата. Если её ещё раз протащить через зону, получится 14 марта.
      expect(dayLabel('2027-03-15', now)).toBe('15 марта');
      expect(dayLabel('2027-01-01', now)).toBe('1 января');
    });
  });

  describe('hhmm / dateTime', () => {
    it('печатает время в московской зоне, а не в UTC', () => {
      const t = new Date('2027-03-15T05:00:00.000Z'); // 08:00 МСК — открытие студии
      expect(hhmm(t)).toBe('08:00');
      expect(dateTime(t)).toContain('08:00');
      expect(dateTime(t)).toContain('15 марта');
    });

    it('поздний слот не уезжает в соседние сутки', () => {
      const t = new Date('2027-03-15T18:00:00.000Z'); // 21:00 МСК того же дня
      expect(hhmm(t)).toBe('21:00');
      expect(dateTime(t)).toContain('15 марта');
    });
  });

  describe('в зоне тенанта, а не всегда в Москве', () => {
    const VLA = 'Asia/Vladivostok'; // UTC+10

    it('время слота печатается в зоне студии', () => {
      // Владивосток открывается в 08:00 местного = 22:00 UTC предыдущих суток. С захардкоженной
      // Москвой клиенту показывали кнопку «01:00» — студия в это время закрыта.
      const open = new Date('2027-07-12T22:00:00.000Z');
      expect(hhmm(open, VLA)).toBe('08:00');
      expect(hhmm(open, 'Europe/Moscow')).toBe('01:00'); // так врали раньше
      expect(dateTime(open, VLA)).toContain('13 июля'); // и день в зоне студии уже другой
    });

    it('«Сегодня» считается по календарю студии', () => {
      const now = new Date('2027-07-12T22:00:00.000Z'); // во Владивостоке уже 13-е, в Москве ещё 13-е 01:00
      expect(zonedDay(now, VLA)).toBe('2027-07-13');
      expect(dayLabel('2027-07-13', now, VLA)).toBe('Сегодня');
      expect(dayLabel('2027-07-14', now, VLA)).toBe('Завтра');
    });
  });

  describe('carLabel', () => {
    it('склеивает марку, модель и номер', () => {
      expect(carLabel({ make: 'BMW', model: 'X5', plate: 'А123БВ77' })).toBe('BMW X5, А123БВ77');
    });

    it('без номера — только марка и модель', () => {
      expect(carLabel({ make: 'BMW', model: 'X5', plate: null })).toBe('BMW X5');
    });
  });

  describe('rows', () => {
    const btn = (n: number) => ({ text: String(n), data: `slot:${n}` });

    it('режет кнопки на ряды и не теряет хвост', () => {
      expect(rows([1, 2, 3, 4, 5].map(btn), 2)).toEqual([
        [btn(1), btn(2)],
        [btn(3), btn(4)],
        [btn(5)], // неполный ряд остаётся
      ]);
    });

    it('пустой список — пустая клавиатура', () => {
      expect(rows([], 3)).toEqual([]);
    });
  });
});
