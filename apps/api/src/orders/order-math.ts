import { OrderStatus, PaymentMethod, Prisma, VehicleClass } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { ORDER_CODES } from './order-error-codes';

export interface PricedItem {
  price: Prisma.Decimal;
  qty: number;
}

export function orderTotals(items: PricedItem[], discount: Prisma.Decimal) {
  const worksTotal = items.reduce((sum, i) => sum.add(i.price.mul(i.qty)), new Prisma.Decimal(0));
  const total = Prisma.Decimal.max(worksTotal.sub(discount), new Prisma.Decimal(0));
  return { worksTotal, total };
}

/** Coverage of the bill shown by the stripe on a calendar tile. */
export type PaidState = 'none' | 'partial' | 'full';

/**
 * Состояние оплаты заказа: тот же расчёт, что у `/reports/debtors` и карточки заказа — итог СО СКИДКОЙ
 * против суммы платежей и списанных бонусов. Календарю нужны не цифры, а одно из трёх слов, поэтому суммы наружу не едут.
 *
 * ПУСТОЙ ЗАКАЗ И ЗАКАЗ, У КОТОРОГО НЕЧЕГО ПЛАТИТЬ, — РАЗНЫЕ ВЕЩИ, и различает их наличие СТРОК, а не
 * итог: у обоих он ноль. У только что открытого из брони заказа строк ещё нет, впереди работа и счёт —
 * это `none`. А заказ, где строки есть, но скидка съела их целиком, долга не имеет и иметь не может:
 * платёж туда не внести (`addPayment` отвергает сумму больше остатка), поэтому серая полоса осталась бы
 * на нём навсегда, утверждая «денег не приняли» там, где их и не ждут. Такой заказ закрыт — `full`.
 *
 * Переплата (`paid > total`) — тоже `full`. Через `addPayment` она невозможна (платёж больше остатка
 * отвергается), но старые строки и правки руками существуют, и «больше итога» обязано читаться как
 * оплачено, а не проваливаться в `partial`.
 *
 * РЕШАЕТ ОСТАТОК, А НЕ ЗНАК СУММЫ ПЛАТЕЖЕЙ, и это тот же остаток, по которому весь остальной код
 * называет клиента должником (`total - paid` в `/reports/debtors` и на карточке заказа). Разница видна
 * там, где суммы уходят в минус: у заказа со скидкой на весь итог и возвратом больше принятого остаток
 * положительный — клиент должен, — а правило «строки есть, итог ноль ⇒ оплачено» красило бы такой заказ
 * зелёным. Два ответа про одни деньги на двух экранах хуже, чем неудобный ответ на одном.
 *
 * Оплата по СЧЁТУ сюда не попадает: `Payment` висит либо на заказе, либо на счёте, и у заказа юрлица
 * (`settlement: COMPANY_ACCOUNT`) платежей нет вовсе — он их не принимает. Такой заказ остаётся `none`,
 * и полоса у него серая, а не красная: деньги придут на счёт, это обычный ход дела, а не долг.
 */
export function paidStateOf(
  items: PricedItem[],
  discount: Prisma.Decimal,
  payments: Array<{ amount: Prisma.Decimal }>,
  bonusRedeemed = new Prisma.Decimal(0),
): PaidState {
  const covered = payments.reduce((sum, p) => sum.add(p.amount), bonusRedeemed);
  const { total } = orderTotals(items, discount);
  const remaining = total.sub(covered);
  // Долга нет: либо заплатили всё, либо платить было нечего. Пустой заказ сюда попадает только с
  // деньгами — без строк и без платежей он ещё ничей, и это `none`.
  if (remaining.lte(0)) return items.length > 0 || covered.gt(0) ? 'full' : 'none';
  return covered.gt(0) ? 'partial' : 'none';
}

/** Чем платили: наличными, безналично, или и так и так. `null` — сказать нечего. */
export type PayMethodTag = 'CASH' | 'CASHLESS' | 'MIXED';

/**
 * ЧЕМ ЗАПЛАТИЛИ ЗА ЗАКАЗ — одним словом, для плитки календаря.
 *
 * Просьба студии: свести кассу за смену взглядом по сетке, а не открывая каждый заказ. Поэтому
 * `CARD`, `TRANSFER` и `SBP_QR` схлопываются в один БЕЗНАЛ: для кассы это один вопрос — пробивать ли
 * наличные, — а различать перевод и СБП на плитке значит тратить место на разницу, которой нет в
 * работе.
 *
 * СЧИТАЕТ ИТОГ, А НЕ СПИСОК. Метка есть только если заказ деньги УДЕРЖАЛ: сумма всех платежей больше
 * нуля. Иначе заказ, где тысячу приняли наличными и наличными же вернули, напечатал бы «НАЛ» — то
 * есть «расплатились» про заказ, по которому не заплачено ничего, и полоса слева при этом серая.
 *
 * А сами способы собираются только из платежей СО ЗНАКОМ ПЛЮС: возврат говорит, чем ВЕРНУЛИ.
 * Вернули наличными то, что пришло картой, — платили всё равно картой.
 *
 * Соблазн написать «метка есть ровно тогда, когда полоса не серая» надо погасить: у заказа, где
 * скидка съела весь итог, полоса ЗЕЛЁНАЯ, а платежей нет ни одного. Связь односторонняя — метка
 * есть ⇒ полоса не серая, не наоборот.
 */
export function payMethodOf(payments: Array<{ amount: Prisma.Decimal; method: PaymentMethod }>): PayMethodTag | null {
  const kept = payments.reduce((sum, p) => sum.add(p.amount), new Prisma.Decimal(0));
  if (kept.lte(0)) return null;

  let cash = false;
  let cashless = false;
  for (const p of payments) {
    if (p.amount.lte(0)) continue;
    if (p.method === 'CASH') cash = true;
    else cashless = true;
  }
  if (cash && cashless) return 'MIXED';
  if (cash) return 'CASH';
  return cashless ? 'CASHLESS' : null;
}

/**
 * СКОЛЬКО ПРИШЛО наличными и безналом — суммы, а не метка. Делёж тот же, что у `payMethodOf`: `CASH` —
 * наличные, всё прочее — безнал. Возврат вычитается из того способа, КАКИМ вернули: это деньги, которые
 * ушли из кассы или со счёта, и итог дня обязан сойтись с кассой, а не с намерением.
 */
export function paidByMethod(payments: Array<{ amount: Prisma.Decimal; method: PaymentMethod }>) {
  let cash = new Prisma.Decimal(0);
  let cashless = new Prisma.Decimal(0);
  for (const p of payments) {
    if (p.method === 'CASH') cash = cash.add(p.amount);
    else cashless = cashless.add(p.amount);
  }
  return { cash, cashless };
}

/** Услуга в том виде, в каком её видит оценка: открытая она или прайсовая, и почём по классам. */
export interface EstimateService {
  openPrice: boolean;
  prices: Array<{ vehicleClass: VehicleClass; price: Prisma.Decimal }>;
}

export interface BookingEstimate {
  total: Prisma.Decimal;
  /** Сколько строк удалось оценить. Ненулевой итог при нуле оценённых строк невозможен. */
  priced: number;
  /** Услуги «цена по осмотру», сумму которых ещё не назвали. */
  unpricedOpen: number;
  /** Фиксированные услуги без цены для этого класса — или запись, где машины ещё нет. */
  unpricedFixed: number;
}

/**
 * ВО СКОЛЬКО ОБОЙДЁТСЯ ЗАПИСЬ, ПО ПРАЙСУ. Это ОЦЕНКА, а не счёт: заказа ещё нет, деньги не начислены.
 *
 * Зеркало `createFromBooking` — того самого пути, которым бронь и станет заказом:
 *  · строка на КАЖДЫЙ элемент `serviceIds`, повторы не схлопываются (`orders.service.ts:343`);
 *  · архивные услуги считаются — `priceItems` намеренно не смотрит на `active`;
 *  · у открытой цены матрицы классов нет, сумма берётся из `BookingServicePrice`.
 *
 * НИЧЕГО НЕ БРОСАЕТ, в отличие от `priceItems`. Тот создаёт позиции и обязан отвергнуть услугу без
 * цены; эта считает для ЭКРАНА, где «нечем оценить» — законное состояние (машину ещё не назвали, цену
 * решают на осмотре), и падение календаря было бы ответом не по вопросу.
 *
 * ДВА ВИДА «БЕЗ ЦЕНЫ» НЕ СКЛАДЫВАЮТСЯ В ОДНО ЧИСЛО: у одного причина «решим на осмотре», у другого
 * «в прайсе дырка», и экран говорит о них разное — ровно как карточка записи (`booking-detail`).
 */
export function estimateBooking(
  serviceIds: string[],
  servicesById: Map<string, EstimateService>,
  vehicleClass: VehicleClass | null,
  openPrices: Array<{ serviceId: string; price: Prisma.Decimal }>,
): BookingEstimate {
  const openPriceBy = new Map(openPrices.map((p) => [p.serviceId, p.price]));
  let total = new Prisma.Decimal(0);
  let priced = 0;
  let unpricedOpen = 0;
  let unpricedFixed = 0;

  for (const serviceId of serviceIds) {
    const service = servicesById.get(serviceId);
    // Услуги нет в справочнике вовсе — считаем её неоценённой. Так не бывает (услуги архивируются, а
    // не удаляются), но календарь целого дня не должен падать из-за одной строки.
    if (!service) {
      unpricedFixed += 1;
      continue;
    }
    if (service.openPrice) {
      const named = openPriceBy.get(serviceId);
      // СТРОГО БОЛЬШЕ НУЛЯ, и `if (named)` этого НЕ проверяет: `Decimal(0)` — объект, то есть истина.
      // Ноль или минус в этой строке `priceItems` отвергает (400), заказ по такой брони не откроется —
      // а оценка показала бы «≈ 0 ₽», ту самую бесплатную работу, которой на экране быть не должно.
      // Через API таких строк не завести (`persistOpenPrices` требует > 0); правило держит данные,
      // пришедшие мимо неё.
      if (named && named.gt(0)) {
        total = total.add(named);
        priced += 1;
      } else {
        unpricedOpen += 1;
      }
      continue;
    }
    const row = vehicleClass ? service.prices.find((p) => p.vehicleClass === vehicleClass) : undefined;
    if (row) {
      total = total.add(row.price);
      priced += 1;
    } else {
      unpricedFixed += 1;
    }
  }

  return { total, priced, unpricedOpen, unpricedFixed };
}

/**
 * material id -> total quantity consumed, from service norms scaled by item qty AND by the car's class.
 *
 * The vehicle factor is the whole point of the third argument. A Land Cruiser drinks more polish than a
 * Rio; the PRICE has always known that (ServicePrice is per vehicle class), but the norm did not — it was
 * one number per service, applied to every car alike. So the write-off was too small on big cars and too
 * big on small ones, and with it the cost, and with it the margin.
 *
 * The factor is per STUDIO, not per norm: a full «service × material × 5 classes» matrix is hundreds of
 * fields nobody fills in. It defaults to 1.000, which is the identity — a studio that never touches the
 * dials keeps exactly the behaviour it had.
 */
export function aggregateWriteoff(
  items: Array<{ serviceId: string; qty: number }>,
  normsByService: Map<string, Array<{ materialId: string; qtyNorm: Prisma.Decimal }>>,
  vehicleFactor: Prisma.Decimal = new Prisma.Decimal(1),
): Map<string, Prisma.Decimal> {
  const totals = new Map<string, Prisma.Decimal>();
  for (const item of items) {
    const norms = normsByService.get(item.serviceId) ?? [];
    for (const norm of norms) {
      // Rounded to the stock column's 3 decimals ONCE, per line — not per car, not at the end. Litres of
      // stock are Decimal(12,3); anything finer is a number the shelf cannot hold anyway.
      const add = norm.qtyNorm.mul(item.qty).mul(vehicleFactor).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
      totals.set(norm.materialId, (totals.get(norm.materialId) ?? new Prisma.Decimal(0)).add(add));
    }
  }
  return totals;
}

/** The studio's five dials, in the shape the write-off needs: one number for the car in front of you. */
export function vehicleFactorOf(
  vehicleClass: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN',
  settings: {
    factorPassenger: Prisma.Decimal;
    factorCrossover: Prisma.Decimal;
    factorSuv: Prisma.Decimal;
    factorPickup: Prisma.Decimal;
    factorVan: Prisma.Decimal;
  } | null,
): Prisma.Decimal {
  // No settings row ⇒ identity. A studio that has never opened the settings must not have its write-offs
  // silently change the day this code ships.
  if (!settings) return new Prisma.Decimal(1);
  switch (vehicleClass) {
    case 'PASSENGER':
      return settings.factorPassenger;
    case 'CROSSOVER':
      return settings.factorCrossover;
    case 'SUV':
      return settings.factorSuv;
    case 'PICKUP':
      return settings.factorPickup;
    case 'VAN':
      return settings.factorVan;
  }
}

// DELIVERED is intentionally absent: it is reached only through the deliver/write-off path.
// NEW -> READY: the booking sheet skips «Начать работу» (Slava, 20.11). IN_PROGRESS has no side effects
// to lose — `changeStatus` only notifies on READY.
const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['IN_PROGRESS', 'READY'],
  IN_PROGRESS: ['READY'],
  READY: [],
  DELIVERED: [],
};

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!ALLOWED[from].includes(to)) {
    throw badRequestWithCode(`Illegal order status transition ${from} -> ${to}`, ORDER_CODES.ILLEGAL_STATUS_TRANSITION);
  }
}
