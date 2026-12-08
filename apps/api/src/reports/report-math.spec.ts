import { Prisma } from '@prisma/client';
import { parseRange, avgCheck, commissionByMaster, commissionLinesByMaster, orderPayByMaster, orderPayLinesByMaster, studioLeftOf, type ItemForCommission } from './report-math';
import { BadRequestException } from '@nestjs/common';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('parseRange', () => {
  it('builds a UTC inclusive window', () => {
    const { start, end } = parseRange('2026-07-01', '2026-07-31');
    expect(start.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(end.toISOString()).toBe('2026-07-31T23:59:59.999Z');
  });
  it('rejects invalid or reversed ranges', () => {
    expect(() => parseRange('nope', '2026-07-31')).toThrow(BadRequestException);
    expect(() => parseRange('2026-07-31', '2026-07-01')).toThrow(BadRequestException);
  });
});

describe('avgCheck', () => {
  it('divides revenue by count, 2dp', () => {
    expect(avgCheck(D(1000), 3).toString()).toBe('333.33');
  });
  it('is zero for no orders', () => {
    expect(avgCheck(D(0), 0).toString()).toBe('0');
  });
});

const item = (over: Partial<ItemForCommission>): ItemForCommission => ({
  price: D(10000), qty: 1, serviceId: 's1',
  masterStudioCutKind: 'PCT', masterStudioCutValue: D(50),
  masters: [{ userId: 'a', sharePct: D(100) }],
  ...over,
});

describe('commissionByMaster — студия забирает долю, остаток мастерам', () => {
  test('personal percentages apply to gross work by share; fixed-ruble rules keep their pool', () => {
    const masters = [
      { userId: 'a', sharePct: D(50), personalPercent: D(30) },
      { userId: 'b', sharePct: D(50), personalPercent: D(40) },
    ];
    const pay = (line: ItemForCommission) =>
      [...commissionByMaster([line], null).values()].map((v) => v.commission.toFixed(2));
    expect(pay(item({ masters }))).toEqual(['1500.00', '2000.00']);
    expect(pay(item({ masters, masterStudioCutKind: 'MASTER_FIXED', masterStudioCutValue: D(900) }))).toEqual(['450.00', '450.00']);
    expect(pay(item({ masters, masterStudioCutKind: 'FIXED', masterStudioCutValue: D(900) }))).toEqual(['4550.00', '4550.00']);
    const mixed = [{ ...masters[0], personalPercent: D(0) }, { ...masters[1], personalPercent: null }];
    expect(pay(item({ masters: mixed }))).toEqual(['0.00', '2500.00']);
  });
  test('PCT: студия 50% — мастеру половина пула', () => {
    const out = commissionByMaster([item({})], null);
    expect(out.get('a')!.commission.toString()).toBe('5000'); // пул 5000 × 100%
  });

  test('PCT два мастера 60/40 от пула', () => {
    const out = commissionByMaster(
      [item({ masters: [{ userId: 'a', sharePct: D(60) }, { userId: 'b', sharePct: D(40) }] })],
      null,
    );
    expect(out.get('a')!.commission.toString()).toBe('3000'); // 5000×60%
    expect(out.get('b')!.commission.toString()).toBe('2000'); // 5000×40%
  });

  test('FIXED: студия забирает фикс, остаток мастеру', () => {
    const out = commissionByMaster([item({ masterStudioCutKind: 'FIXED', masterStudioCutValue: D(3000) })], null);
    expect(out.get('a')!.commission.toString()).toBe('7000'); // 10000 − 3000
  });

  test('FIXED больше стоимости — пул клампится в 0', () => {
    const out = commissionByMaster([item({ price: D(2000), masterStudioCutKind: 'FIXED', masterStudioCutValue: D(3000) })], null);
    expect(out.get('a')!.commission.toString()).toBe('0');
  });

  test('works остаётся полной стоимостью доли (не пулом)', () => {
    const out = commissionByMaster([item({})], null);
    expect(out.get('a')!.works.toString()).toBe('10000'); // works = цена×доля, НЕ пул
  });

  test('округление один раз на (заказ, мастер) по двум позициям', () => {
    // Discriminating case: each item's per-master payout carries a 3rd decimal (…5), so per-item
    // rounding would diverge from round-once. Line 100 with PCT 66.67 → studioCut 66.67 → pool 33.33;
    // share 50 → per-item payout 16.665. Two items: round-once R2(33.33)=33.33 (correct), but a buggy
    // per-item-rounding impl would give R2(16.665)+R2(16.665)=16.67+16.67=33.34. Assert the correct 33.33.
    const it = () => item({ price: D(100), masterStudioCutKind: 'PCT', masterStudioCutValue: D(66.67), masters: [{ userId: 'a', sharePct: D(50) }] });
    const out = commissionByMaster([it(), it()], null);
    expect(out.get('a')!.commission.toString()).toBe('33.33');
  });

  test('PCT > 100 — пул клампится в 0 (не полагаемся на дальний валидатор)', () => {
    const out = commissionByMaster([item({ masterStudioCutValue: D(120) })], null);
    expect(out.get('a')!.commission.toString()).toBe('0');
  });

  test('FIXED отрицательный — доля студии не уходит в минус, мастер не переплачен сверх стоимости', () => {
    // A negative cut would inflate the pool above lineTotal; studioCutOf floors the cut at 0 for both kinds.
    const out = commissionByMaster([item({ masterStudioCutKind: 'FIXED', masterStudioCutValue: D(-500) })], null);
    expect(out.get('a')!.commission.toString()).toBe('10000'); // пул = lineTotal, не 10500
  });
});

describe('commissionByMaster — участники (резолюция мастеров сохранена)', () => {
  test('одиночный legacy-мастер через masterId (без masters[]) получает весь пул', () => {
    const out = commissionByMaster(
      [{ price: D(1000), qty: 2, masterId: 'm1', masterStudioCutKind: 'PCT', masterStudioCutValue: D(40) }],
      null,
    );
    // lineTotal 2000, studioCut 800, пул 1200, доля 100%
    expect(out.get('m1')!.works.toString()).toBe('2000'); // works = lineTotal × 100%
    expect(out.get('m1')!.commission.toString()).toBe('1200');
  });

  test('откат на мастера заказа, когда у позиции нет ни masters[], ни masterId', () => {
    const out = commissionByMaster(
      [{ price: D(500), qty: 1, masterId: null, masterStudioCutKind: 'PCT', masterStudioCutValue: D(20) }],
      'mo',
    );
    // lineTotal 500, studioCut 100, пул 400
    expect(out.get('mo')!.commission.toString()).toBe('400');
  });

  test('masters[] перекрывает legacy masterId', () => {
    const out = commissionByMaster(
      [item({ masterId: 'legacy', masters: [{ userId: 'x', sharePct: D(100) }] })],
      null,
    );
    expect(out.has('legacy')).toBe(false);
    expect(out.get('x')!.commission.toString()).toBe('5000');
  });

  test('позиция без действующего мастера отбрасывается', () => {
    const out = commissionByMaster(
      [{ price: D(100), qty: 1, masterId: null, masterStudioCutKind: 'PCT', masterStudioCutValue: D(50) }],
      null,
    );
    expect(out.size).toBe(0);
  });
});


describe('MASTER_FIXED — мастеру фиксированно за единицу работы', () => {
  const glass = (over: Partial<ItemForCommission>) =>
    item({ price: D(5000), masterStudioCutKind: 'MASTER_FIXED', masterStudioCutValue: D(1500), ...over });

  test('мастеру ровно N, студии остальное', () => {
    expect(commissionByMaster([glass({})], null).get('a')!.commission.toString()).toBe('1500');
  });
  test('N умножается на количество', () => {
    expect(commissionByMaster([glass({ qty: 2 })], null).get('a')!.commission.toString()).toBe('3000');
  });
  test('не больше цены строки', () => {
    expect(commissionByMaster([glass({ price: D(1000) })], null).get('a')!.commission.toString()).toBe('1000');
  });
  test('делится между участниками по долям', () => {
    const out = commissionByMaster(
      [glass({ masters: [{ userId: 'a', sharePct: D(50) }, { userId: 'b', sharePct: D(50) }] })],
      null,
    );
    expect(out.get('a')!.commission.toString()).toBe('750');
    expect(out.get('b')!.commission.toString()).toBe('750');
  });
});


describe('orderPayByMaster — расходы заказа', () => {
  const items = [item({ masters: [{ userId: 'a', sharePct: D(100) }] })];

  test('без строк PAY — тот же авторасчёт', () => {
    const auto = commissionByMaster(items, null);
    const pay = orderPayByMaster(items, null, []);
    expect(pay.get('a')!.commission.toString()).toBe(auto.get('a')!.commission.toString());
  });

  test('зарплата вписана другому — мастер строки получает свои проценты, вписанный — ровно вписанное', () => {
    const auto = commissionByMaster(items, null).get('a')!.commission;
    const pay = orderPayByMaster(items, null, [{ userId: 'e', amount: D('100000') }]);
    expect(pay.get('e')!.commission.toString()).toBe('100000');
    expect(pay.get('a')!.commission.toString()).toBe(auto.toString());
    expect(pay.get('a')!.works.toString()).toBe('10000');
  });

  test('зарплата вписана самому мастеру — заменяет его проценты, а не прибавляется к ним', () => {
    const pay = orderPayByMaster(items, null, [{ userId: 'a', amount: D('1500') }]);
    expect(pay.get('a')!.commission.toString()).toBe('1500');
    expect(pay.get('a')!.works.toString()).toBe('10000'); // работу он сделал — это остаётся видно
  });

  test('строки «за что начислено»: вписанному — одна «по расходам заказа», остальным — их строки по долям', () => {
    const lines = orderPayLinesByMaster(items, null, [{ userId: 'e', amount: D('7000') }]);
    expect(lines.get('e')).toEqual([{ itemIndex: null, amount: D('7000') }]);
    expect(lines.get('a')).toEqual(commissionLinesByMaster(items, null).get('a'));
    const own = orderPayLinesByMaster(items, null, [{ userId: 'a', amount: D('1500') }]);
    expect(own.get('a')).toEqual([{ itemIndex: null, amount: D('1500') }]);
  });

  test('мойка и оклейка в одном заказе (видео владельца 27.11): мойщик не теряет 35 %, когда оклейщику вписали вручную', () => {
    const two = [
      item({ masters: [{ userId: 'wrap', sharePct: D(100) }] }),
      item({ masters: [{ userId: 'wash', sharePct: D(100) }] }),
    ];
    const auto = commissionByMaster(two, null);
    const pay = orderPayByMaster(two, null, [{ userId: 'wrap', amount: D('3000') }]);
    expect(pay.get('wrap')!.commission.toString()).toBe('3000');
    expect(pay.get('wash')!.commission.toString()).toBe(auto.get('wash')!.commission.toString());
    expect(auto.get('wash')!.commission.gt(0)).toBe(true);
  });

  test('строки сходятся с итогом в обоих режимах', () => {
    for (const rows of [[], [{ userId: 'a', amount: D('3333.33') }], [{ userId: 'e', amount: D('500') }]]) {
      const total = orderPayByMaster(items, null, rows).get('a')!.commission;
      const lines = orderPayLinesByMaster(items, null, rows).get('a') ?? [];
      const sum = lines.reduce((s, l) => s.add(l.amount), D(0));
      expect(sum.toString()).toBe(total.toString());
    }
  });

  test('без PAY строки — те же, что у commissionLinesByMaster', () => {
    expect(orderPayLinesByMaster(items, null, [])).toEqual(commissionLinesByMaster(items, null));
  });
});

describe('studioLeftOf — сколько осталось студии', () => {
  test('итог − материалы склада − зарплаты − плёнка − прочее, может быть отрицательным', () => {
    expect(studioLeftOf({ total: D(547000), materialsCost: D(0), pay: D(100000), film: D(50000), other: D(40000) }).toString()).toBe('357000');
    expect(studioLeftOf({ total: D(10000), materialsCost: D(500), pay: D(12000), film: D(0), other: D(0) }).toString()).toBe('-2500');
  });
});
