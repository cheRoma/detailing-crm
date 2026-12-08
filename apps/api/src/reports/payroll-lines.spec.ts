import { Prisma } from '@prisma/client';
import { commissionByMaster, commissionLinesByMaster, ItemForCommission } from './report-math';

/**
 * ЭТОТ файл — причина, по которой разбор живёт РЯДОМ с расчётом, а не поверх него.
 *
 * Экран, где итог не сходится со строками под ним, врёт вежливо: человек складывает то, что видит,
 * получает другое и перестаёт верить обоим числам. В этом проекте такая порода багов уже была.
 *
 * И сойтись само оно не может. Комиссия округляется ОДИН раз на пару (заказ, мастер) — поверх суммы
 * всех строк заказа. Строки, округлённые каждая по себе, в сумме дают не итог, а копейку в сторону.
 * Поэтому строка — это не «своё число», а доля итога: остаток округления кладётся НА строку, а не
 * прячется. Цена — строка может отличаться от собственного округления на копейку; альтернатива —
 * экран, который не сходится, и она дороже.
 */

const D = (n: string | number) => new Prisma.Decimal(n);

function item(price: string, masters: Array<[string, string]>, cutPct = '20'): ItemForCommission {
  return {
    price: D(price),
    qty: 1,
    masterStudioCutKind: 'PCT',
    masterStudioCutValue: D(cutPct),
    masters: masters.map(([userId, sharePct]) => ({ userId, sharePct: D(sharePct) })),
  };
}

/** Сумма строк мастера — то, что сложит глазами человек на экране. */
const sumLines = (lines: Array<{ amount: Prisma.Decimal }>) =>
  lines.reduce((acc, l) => acc.add(l.amount), D(0));

describe('строки начисления', () => {
  it('сумма строк равна commission из того же расчёта, до копейки', () => {
    const items = [item('1000.00', [['m1', '100']]), item('333.33', [['m1', '100']])];

    const total = commissionByMaster(items, null).get('m1')!.commission;
    const lines = commissionLinesByMaster(items, null).get('m1')!;

    expect(sumLines(lines).toFixed(2)).toBe(total.toFixed(2));
  });

  /**
   * Самый вероятный источник расхождения: работа, поделённая между двумя мастерами. Округление доли
   * считается дважды — в агрегате и в строке, — и если формула переехала не целиком, разойдутся
   * именно здесь, на копейку, и только когда процент некруглый.
   */
  it('доля при нескольких мастерах на одной работе делится так же, как в итоге', () => {
    const items = [
      item('1000.00', [
        ['a', '33.33'],
        ['b', '66.67'],
      ]),
      item('777.77', [
        ['a', '50'],
        ['b', '50'],
      ]),
    ];

    const agg = commissionByMaster(items, null);
    const lines = commissionLinesByMaster(items, null);

    // Порознь — каждый со своим итогом.
    expect(sumLines(lines.get('a')!).toFixed(2)).toBe(agg.get('a')!.commission.toFixed(2));
    expect(sumLines(lines.get('b')!).toFixed(2)).toBe(agg.get('b')!.commission.toFixed(2));
  });

  /**
   * Перебор некруглых цен и долей. Одиночный пример доказывает, что сегодня сошлось; расхождение на
   * округлении живёт ровно в тех числах, которые в тест руками не выпишешь.
   */
  it('сходится на любых некруглых ценах и долях, а не на удачно выбранных', () => {
    const prices = ['0.01', '0.07', '3.33', '99.99', '1234.56', '7777.77'];
    const splits: Array<Array<[string, string]>> = [
      [['a', '100']],
      [
        ['a', '33.33'],
        ['b', '66.67'],
      ],
      [
        ['a', '1'],
        ['b', '99'],
      ],
      [
        ['a', '50'],
        ['b', '25'],
        ['c', '25'],
      ],
    ];

    for (const cut of ['0', '7', '13.5', '50', '100']) {
      for (const split of splits) {
        const items = prices.map((p) => item(p, split, cut));
        const agg = commissionByMaster(items, null);
        const lines = commissionLinesByMaster(items, null);

        for (const [masterId, v] of agg) {
          const got = sumLines(lines.get(masterId) ?? []);
          expect({ cut, split, masterId, sum: got.toFixed(2) }).toEqual({
            cut,
            split,
            masterId,
            sum: v.commission.toFixed(2),
          });
        }
      }
    }
  });

  it('строка знает, к какой позиции заказа она относится', () => {
    const items = [item('100.00', [['m1', '100']]), item('200.00', [['m2', '100']]), item('300.00', [['m1', '100']])];

    const lines = commissionLinesByMaster(items, null);

    // Мастер видит только СВОИ позиции, и по их номерам можно достать услугу и машину.
    expect(lines.get('m1')!.map((l) => l.itemIndex)).toEqual([0, 2]);
    expect(lines.get('m2')!.map((l) => l.itemIndex)).toEqual([1]);
  });

  it('единственный мастер заказа без явного списка тоже получает строки', () => {
    // Старая форма: позиция без `masters`, мастер берётся с заказа. Разбор обязан её понимать —
    // иначе у заказов, заведённых до мультимастера, начисление есть, а строк под ним нет.
    const items: ItemForCommission[] = [
      { price: D('500.00'), qty: 2, masterStudioCutKind: 'PCT', masterStudioCutValue: D('10') },
    ];

    const lines = commissionLinesByMaster(items, 'legacy-master');
    const agg = commissionByMaster(items, 'legacy-master');

    expect(sumLines(lines.get('legacy-master')!).toFixed(2)).toBe(agg.get('legacy-master')!.commission.toFixed(2));
    expect(sumLines(lines.get('legacy-master')!).toFixed(2)).toBe('900.00'); // (500×2) − 10% = 900
  });

  it('без мастера строк нет — и это не пустая строка с нулём', () => {
    const items: ItemForCommission[] = [
      { price: D('100.00'), qty: 1, masterStudioCutKind: 'PCT', masterStudioCutValue: D('20') },
    ];
    expect(commissionLinesByMaster(items, null).size).toBe(0);
  });
});
