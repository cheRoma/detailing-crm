import { Prisma } from '@prisma/client';
import {
  aggregateWriteoff,
  orderTotals,
  paidStateOf,
  payMethodOf,
  assertOrderTransition,
  vehicleFactorOf,
  estimateBooking,
} from './order-math';
import { BadRequestException } from '@nestjs/common';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('orderTotals', () => {
  it('sums items and subtracts discount', () => {
    const t = orderTotals([{ price: D(1000), qty: 2 }, { price: D(500), qty: 1 }], D(300));
    expect(t.worksTotal.toString()).toBe('2500');
    expect(t.total.toString()).toBe('2200');
  });
  it('floors total at zero when discount exceeds works', () => {
    const t = orderTotals([{ price: D(100), qty: 1 }], D(500));
    expect(t.total.toString()).toBe('0');
    expect(t.worksTotal.toString()).toBe('100');
  });
});

describe('paidStateOf', () => {
  const pay = (...amounts: number[]) => amounts.map((a) => ({ amount: D(a) }));

  it.each([
    [0, 2400, 'full'],
    [2000, 400, 'full'],
    [0, 400, 'partial'],
  ])('counts %s cash and %s redeemed points as %s coverage', (cash, bonus, expected) => {
    expect(paidStateOf([{ price: D(2400), qty: 1 }], D(0), pay(Number(cash)), D(bonus))).toBe(expected);
  });

  it('без платежей — none', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(0), [])).toBe('none');
  });

  it('часть суммы — partial', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(0), pay(400))).toBe('partial');
  });

  it('платежи складываются', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(0), pay(400, 600))).toBe('full');
  });

  it('ровно итог — full', () => {
    expect(paidStateOf([{ price: D(500), qty: 2 }], D(0), pay(1000))).toBe('full');
  });

  // Через addPayment переплата невозможна (400), но старые строки существуют, и «больше итога»
  // обязано читаться как оплачено, а не проваливаться в partial.
  it('переплата — full', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(0), pay(1500))).toBe('full');
  });

  it('считает от итога СО СКИДКОЙ', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(300), pay(700))).toBe('full');
  });

  // Только что открытый из брони заказ ещё не имеет строк. Зелёная полоса на нём утверждала бы
  // «расчёт закрыт» — про заказ, по которому не выставлено ни рубля.
  it('пустой заказ без платежей — none, а не full', () => {
    expect(paidStateOf([], D(0), [])).toBe('none');
  });

  // А вот заказ, где строки ЕСТЬ, но скидка съела их целиком, долга не имеет и иметь не может: платёж
  // в него не внести (сумма больше остатка отвергается). Серая полоса осталась бы навсегда.
  it('скидка на всю сумму — full, хотя платежей нет', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(1000), [])).toBe('full');
  });

  it('скидка больше суммы работ — тоже full', () => {
    expect(paidStateOf([{ price: D(100), qty: 1 }], D(500), [])).toBe('full');
  });

  // Бесплатная строка — тот же случай: платить нечего, значит расчёт закрыт.
  it('строка с нулевой ценой без скидки — full', () => {
    expect(paidStateOf([{ price: D(0), qty: 1 }], D(0), [])).toBe('full');
  });

  /**
   * Возврат больше принятого уводит сумму платежей в минус, и остаток становится положительным — то
   * есть клиент должен. Правило «строки есть, итог ноль ⇒ оплачено» покрасило бы такой заказ зелёным,
   * пока `/reports/debtors` считал бы его долгом. Через API отрицательный платёж не создать, но строки
   * правились руками, и два ответа про одни деньги хуже, чем неудобный ответ.
   */
  it('возврат больше принятого на заказе с нулевым итогом — НЕ full', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(1000), pay(-500))).toBe('none');
  });

  it('возврат больше принятого на обычном заказе — none, а не partial', () => {
    expect(paidStateOf([{ price: D(1000), qty: 1 }], D(0), pay(200, -300))).toBe('none');
  });

  // Предоплата на заказ, в который ещё не внесли ни одной строки: деньги пришли, платить не за что.
  it('платёж на пустой заказ — full', () => {
    expect(paidStateOf([], D(0), pay(500))).toBe('full');
  });
});

describe('payMethodOf', () => {
  const p = (amount: number, method: 'CASH' | 'CARD' | 'TRANSFER' | 'SBP_QR') => ({
    amount: new Prisma.Decimal(amount),
    method,
  });

  it('наличные — CASH', () => {
    expect(payMethodOf([p(1000, 'CASH')])).toBe('CASH');
  });

  it('карта, перевод и СБП — один БЕЗНАЛ', () => {
    expect(payMethodOf([p(1000, 'CARD')])).toBe('CASHLESS');
    expect(payMethodOf([p(1000, 'TRANSFER')])).toBe('CASHLESS');
    expect(payMethodOf([p(1000, 'SBP_QR')])).toBe('CASHLESS');
  });

  it('и то и другое — MIXED', () => {
    expect(payMethodOf([p(600, 'CASH'), p(400, 'CARD')])).toBe('MIXED');
  });

  it('два безналичных способа — всё равно один БЕЗНАЛ', () => {
    expect(payMethodOf([p(600, 'CARD'), p(400, 'SBP_QR')])).toBe('CASHLESS');
  });

  it('платежей нет — сказать нечего', () => {
    expect(payMethodOf([])).toBeNull();
  });

  /**
   * ВОЗВРАТ НЕ ГОВОРИТ, ЧЕМ ПЛАТИЛИ. Заказ, где тысячу приняли наличными и наличными же вернули,
   * денег не удержал: полоса слева серая. Напечатать на нём «НАЛ» значило бы сказать «расплатились»
   * про заказ, по которому не заплачено ничего.
   */
  it('полностью возвращённый платёж метки не даёт', () => {
    expect(payMethodOf([p(1000, 'CASH'), p(-1000, 'CASH')])).toBeNull();
  });

  it('возврат больше принятого — тоже ничего', () => {
    expect(payMethodOf([p(1000, 'CARD'), p(-1500, 'CARD')])).toBeNull();
  });

  /** А частичный возврат метку оставляет — деньги у студии есть, и пришли они картой. */
  it('частичный возврат не меняет способа', () => {
    expect(payMethodOf([p(1000, 'CARD'), p(-300, 'CARD')])).toBe('CASHLESS');
  });

  /**
   * И возврат ДРУГИМ способом в набор не идёт: вернули наличными то, что пришло картой, — платили
   * всё равно картой.
   */
  it('возврат другим способом в набор не попадает', () => {
    expect(payMethodOf([p(1000, 'CARD'), p(-300, 'CASH')])).toBe('CASHLESS');
  });
});

describe('estimateBooking', () => {
  const svc = (openPrice: boolean, prices: Array<[string, number]> = []) => ({
    openPrice,
    prices: prices.map(([vehicleClass, price]) => ({ vehicleClass: vehicleClass as never, price: D(price) })),
  });
  const WASH = svc(false, [
    ['PASSENGER', 1000],
    ['SUV', 1500],
  ]);
  const DENT = svc(true); // цена по осмотру: матрицы классов нет по построению

  it('складывает цены КЛАССА машины', () => {
    const e = estimateBooking(['w'], new Map([['w', WASH]]), 'SUV', []);
    expect(e.total.toString()).toBe('1500');
    expect(e.priced).toBe(1);
    expect(e.unpricedOpen).toBe(0);
    expect(e.unpricedFixed).toBe(0);
  });

  // createFromBooking строит позицию на КАЖДЫЙ элемент serviceIds, без схлопывания
  // (orders.service.ts:343). Оценка, схлопнувшая дубль, разошлась бы с заказом из этой же брони.
  it('повтор услуги считается дважды, как его посчитает заказ', () => {
    const e = estimateBooking(['w', 'w'], new Map([['w', WASH]]), 'PASSENGER', []);
    expect(e.total.toString()).toBe('2000');
    expect(e.priced).toBe(2);
  });

  // Запись без машины разрешена с 01.09: класса нет, значит и цены взять неоткуда.
  it('машина не названа — всё фиксированное без цены, а не ноль', () => {
    const e = estimateBooking(['w', 'w'], new Map([['w', WASH]]), null, []);
    expect(e.total.toString()).toBe('0');
    expect(e.priced).toBe(0);
    expect(e.unpricedFixed).toBe(2);
  });

  it('открытая цена: названная сумма идёт в итог', () => {
    const e = estimateBooking(['d'], new Map([['d', DENT]]), 'SUV', [{ serviceId: 'd', price: D(40000) }]);
    expect(e.total.toString()).toBe('40000');
    expect(e.priced).toBe(1);
    expect(e.unpricedOpen).toBe(0);
  });

  /**
   * Дубль услуги С ОТКРЫТОЙ ценой. Сумма названа ОДНА на услугу (`BookingServicePrice` уникален по
   * паре), и `createFromBooking` ставит её КАЖДОЙ позиции — значит и оценка обязана прибавить её
   * дважды. Через API такая бронь не создаётся (`resolveEnd` отвергает повтор), но правило совпадения
   * с заказом не должно зависеть от того, какая дверь пропустила данные.
   */
  it('повтор открытой цены берёт названную сумму на каждое вхождение', () => {
    const e = estimateBooking(['d', 'd'], new Map([['d', DENT]]), 'SUV', [{ serviceId: 'd', price: D(40000) }]);
    expect(e.total.toString()).toBe('80000');
    expect(e.priced).toBe(2);
    expect(e.unpricedOpen).toBe(0);
  });

  it('открытая цена без суммы — «по осмотру», а НЕ ноль', () => {
    const e = estimateBooking(['d'], new Map([['d', DENT]]), 'SUV', []);
    expect(e.total.toString()).toBe('0');
    expect(e.unpricedOpen).toBe(1);
    expect(e.unpricedFixed).toBe(0);
  });

  /**
   * Нулевая и отрицательная названная сумма — НЕ цена. `priceItems` такую строку отвергает (400), то
   * есть заказ по этой брони не откроется вовсе; показать «≈ 0 ₽» значило бы пообещать бесплатную
   * работу. Ловушка в том, что `if (named)` этого не ловит: `Decimal(0)` — объект, а объект истинен.
   */
  it('ноль и минус в открытой цене — не оценка, а «по осмотру»', () => {
    const zero = estimateBooking(['d'], new Map([['d', DENT]]), 'SUV', [{ serviceId: 'd', price: D(0) }]);
    expect(zero.total.toString()).toBe('0');
    expect(zero.priced).toBe(0);
    expect(zero.unpricedOpen).toBe(1);

    const negative = estimateBooking(['d'], new Map([['d', DENT]]), 'SUV', [{ serviceId: 'd', price: D(-100) }]);
    expect(negative.total.toString()).toBe('0');
    expect(negative.priced).toBe(0);
    expect(negative.unpricedOpen).toBe(1);
  });

  // Дырка в прайсе и «решим на осмотре» — разные причины отсутствия цены, и экран говорит о них
  // по-разному (booking-detail.tsx:89-91). Смешать их значит соврать на одном из двух.
  it('нет цены для класса — unpricedFixed, остальное сложено', () => {
    const e = estimateBooking(
      ['w', 'd'],
      new Map([
        ['w', WASH],
        ['d', DENT],
      ]),
      'VAN',
      [{ serviceId: 'd', price: D(5000) }],
    );
    expect(e.total.toString()).toBe('5000');
    expect(e.unpricedFixed).toBe(1);
    expect(e.unpricedOpen).toBe(0);
  });

  it('услуги нет в справочнике — считается неоценённой, не роняет расчёт', () => {
    const e = estimateBooking(['gone'], new Map(), 'SUV', []);
    expect(e.total.toString()).toBe('0');
    expect(e.unpricedFixed).toBe(1);
  });

  it('пустая запись — нули без всякой цены', () => {
    const e = estimateBooking([], new Map(), 'SUV', []);
    expect(e.total.toString()).toBe('0');
    expect(e.priced).toBe(0);
    expect(e.unpricedOpen).toBe(0);
    expect(e.unpricedFixed).toBe(0);
  });
});

describe('aggregateWriteoff', () => {
  it('sums qtyNorm * item qty across services sharing a material', () => {
    // service A uses 50 of mat1; service B uses 20 of mat1 and 5 of mat2
    const normsByService = new Map<string, Array<{ materialId: string; qtyNorm: Prisma.Decimal }>>([
      ['svcA', [{ materialId: 'mat1', qtyNorm: D(50) }]],
      ['svcB', [{ materialId: 'mat1', qtyNorm: D(20) }, { materialId: 'mat2', qtyNorm: D(5) }]],
    ]);
    const result = aggregateWriteoff([{ serviceId: 'svcA', qty: 2 }, { serviceId: 'svcB', qty: 3 }], normsByService);
    // mat1 = 50*2 + 20*3 = 160 ; mat2 = 5*3 = 15
    expect(result.get('mat1')!.toString()).toBe('160');
    expect(result.get('mat2')!.toString()).toBe('15');
  });
  it('returns an empty map when services have no norms', () => {
    const result = aggregateWriteoff([{ serviceId: 'svcA', qty: 1 }], new Map());
    expect(result.size).toBe(0);
  });
});

describe('assertOrderTransition', () => {
  it('allows NEW -> IN_PROGRESS -> READY', () => {
    expect(() => assertOrderTransition('NEW', 'IN_PROGRESS')).not.toThrow();
    expect(() => assertOrderTransition('IN_PROGRESS', 'READY')).not.toThrow();
  });
  it('allows NEW -> READY (the booking sheet skips «Начать работу», 20.11)', () => {
    expect(() => assertOrderTransition('NEW', 'READY')).not.toThrow();
  });
  it('rejects going back from READY', () => {
    expect(() => assertOrderTransition('READY', 'NEW')).toThrow(BadRequestException);
    expect(() => assertOrderTransition('READY', 'IN_PROGRESS')).toThrow(BadRequestException);
  });
  it('rejects DELIVERED via the status endpoint (delivery has its own path)', () => {
    expect(() => assertOrderTransition('READY', 'DELIVERED')).toThrow(BadRequestException);
  });
  it('rejects any transition out of DELIVERED', () => {
    expect(() => assertOrderTransition('DELIVERED', 'READY')).toThrow(BadRequestException);
  });
});

/**
 * Vehicle factors — the number that was missing, and what it was quietly costing.
 *
 * A Land Cruiser takes more polish than a Rio. The PRICE has always known that (services are priced per
 * vehicle class); the consumption norm did not. So the write-off was too small on every big car, its cost
 * was understated, and its margin looked better than it was. These tests are the correction.
 */
describe('vehicleFactorOf', () => {
  const settings = {
    factorPassenger: D('0.8'),
    factorCrossover: D('0.9'),
    factorSuv: D('1.4'),
    factorPickup: D('1.3'),
    factorVan: D('1.5'),
  };

  it('picks the dial for the car in front of you', () => {
    expect(vehicleFactorOf('PASSENGER', settings).toString()).toBe('0.8');
    expect(vehicleFactorOf('CROSSOVER', settings).toString()).toBe('0.9');
    expect(vehicleFactorOf('SUV', settings).toString()).toBe('1.4');
    expect(vehicleFactorOf('PICKUP', settings).toString()).toBe('1.3');
    expect(vehicleFactorOf('VAN', settings).toString()).toBe('1.5');
  });

  it('no settings row is the IDENTITY, not a zero', () => {
    // A studio that has never opened the settings must not have its write-offs change the day this ships.
    // A zero here would silently stop writing off anything at all.
    expect(vehicleFactorOf('SUV', null).toString()).toBe('1');
    expect(vehicleFactorOf('PASSENGER', null).toString()).toBe('1');
  });
});

describe('aggregateWriteoff with size factor', () => {
  const norms = new Map<string, Array<{ materialId: string; qtyNorm: Prisma.Decimal }>>([
    ['polish', [{ materialId: 'paste', qtyNorm: D('0.25') }]],
  ]);

  it('a big car eats more of the same job', () => {
    const suv = aggregateWriteoff([{ serviceId: 'polish', qty: 1 }], norms, D('1.4'));
    const small = aggregateWriteoff([{ serviceId: 'polish', qty: 1 }], norms, D('0.8'));

    expect(suv.get('paste')!.toString()).toBe('0.35'); // 0.25 × 1.4
    expect(small.get('paste')!.toString()).toBe('0.2'); // 0.25 × 0.8
  });

  it('factor 1 leaves the old behaviour untouched, to the last drop', () => {
    const withFactor = aggregateWriteoff([{ serviceId: 'polish', qty: 3 }], norms, D(1));
    const without = aggregateWriteoff([{ serviceId: 'polish', qty: 3 }], norms);

    expect(withFactor.get('paste')!.toString()).toBe('0.75');
    expect(without.get('paste')!.toString()).toBe('0.75');
  });

  it('rounds to the three decimals stock is actually kept in', () => {
    // 0.25 × 1.333 = 0.33325 — the shelf cannot hold that, and neither can the column.
    const odd = aggregateWriteoff([{ serviceId: 'polish', qty: 1 }], norms, D('1.333'));
    expect(odd.get('paste')!.toString()).toBe('0.333');
  });
});
