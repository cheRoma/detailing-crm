import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MAX_SALARY, UpsertProfileDto } from './upsert-profile.dto';

/**
 * ЧТО ИМЕННО ПРОПУСКАЕТ `null`, И ПОЧЕМУ ЗДЕСЬ НЕТ `@ValidateIf`.
 *
 * Снять оклад можно только явным `null` — без него человек, переведённый с оклада на процент,
 * продолжал бы его получать (этот дефект уже был: `salary: null` работал как no-op, и его закрепил
 * тест, писавшийся против 500-й). Пропускает `null` ОДИН `@IsOptional()`, условие которого —
 * `value !== null && value !== undefined`.
 *
 * Рядом стоял `@ValidateIf((o) => o.salary !== null)` — условие, строго вложенное в предыдущее, а
 * значит неспособное изменить исход. Он был мёртвым, и хуже: выглядел как то, на чём держится
 * снятие оклада. Этот тест закрепляет обе половины — и что `null` проходит, и что мусор по-прежнему
 * отвергается, — чтобы удаление декоратора нельзя было принять за ослабление проверки.
 */
describe('UpsertProfileDto.salary', () => {
  const check = (payload: unknown) =>
    validateSync(plainToInstance(UpsertProfileDto, payload) as object).flatMap((e) =>
      Object.keys(e.constraints ?? {}),
    );

  it('null проходит — это «снять оклад», а не мусор', () => {
    expect(check({ salary: null })).toEqual([]);
  });

  it('отсутствие ключа проходит — это «не трогать»', () => {
    expect(check({})).toEqual([]);
  });

  it('нормальная сумма проходит', () => {
    expect(check({ salary: 60000 })).toEqual([]);
  });

  it('не-число отвергается', () => {
    expect(check({ salary: 'сорок тысяч' })).toContain('isNumber');
  });

  it('отрицательный оклад отвергается', () => {
    expect(check({ salary: -1 })).toContain('min');
  });

  /**
   * Потолок стоит не для красоты: оклад «за смену» умножается на число смен (до 366), и без него
   * нелепое число переполнило бы `Decimal(12,2)` не при вводе, а при НАЧИСЛЕНИИ — то есть отказ
   * пришёл бы в момент расчёта зарплаты.
   */
  it('оклад выше потолка отвергается', () => {
    expect(check({ salary: MAX_SALARY + 1 })).toContain('max');
  });
});
