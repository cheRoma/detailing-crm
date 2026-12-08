import { Prisma, VehicleClass } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { ORDER_CODES } from './order-error-codes';
import { orderTotals } from './order-math';

export interface RepriceLine {
  itemId: string;
  serviceName: string;
  qty: number;
  /** Fixed-2, как все деньги наружу. */
  price: string;
  newPrice: string;
  /** Открытая цена: сумму назвал человек, класс её не двигает. */
  openPrice: boolean;
}

export interface RepriceResult {
  lines: RepriceLine[];
  /** Итоги ПО СТРОКАМ, без скидки: скидку знает вызывающий. */
  itemsTotal: string;
  newItemsTotal: string;
  /** Услуги, у которых нет цены для нового класса. Непусто ⇒ операция невозможна целиком. */
  missing: string[];
}

const lineSelect = { id: true, price: true, qty: true, openPrice: true, service: { select: { name: true } } } as const;

function priceLine(item: Prisma.OrderItemGetPayload<{ select: typeof lineSelect }>, next = item.price): RepriceLine {
  return {
    itemId: item.id, serviceName: item.service.name, qty: item.qty, openPrice: item.openPrice,
    price: item.price.toFixed(2), newPrice: next.toFixed(2),
  };
}

/** A wash freezes the class. The only payable prices are the ones already on the order. */
export async function storedPricePreview(db: Prisma.TransactionClient, orgId: string, orderId: string): Promise<RepriceResult> {
  const items = await db.orderItem.findMany({
    where: { orderId, order: { orgId } }, select: lineSelect, orderBy: { id: 'asc' },
  });
  const total = orderTotals(items, new Prisma.Decimal(0)).worksTotal.toFixed(2);
  return { lines: items.map((item) => priceLine(item)), itemsTotal: total, newItemsTotal: total, missing: [] };
}

/**
 * Что станет с ценами заказа при переходе на другой класс.
 *
 * ОДНО ТЕЛО НА ДВЕ ДВЕРИ: превью показывает результат, PATCH его применяет. Второе место, где
 * считаются цены, однажды разойдётся с первым — этот проект уже платил за четыре копии денежных
 * хелперов и за две двери у печати акта.
 *
 * Ничего не пишет. Пересчитывает ЦЕНЫ существующих строк, а не пересобирает набор: человек менял
 * класс, а не состав. Пересборка (`deleteMany + create`, как в `update()`) уничтожила бы разбиение
 * между мастерами и группы комплексов.
 */
export async function computeReprice(
  tx: Prisma.TransactionClient,
  orgId: string,
  orderId: string,
  toClass: VehicleClass,
): Promise<RepriceResult> {
  // `order: { orgId }` — а не просто `orderId`. Оба вызывающих и так проверяют владение (один под
  // локом, второй чтением заказа), поэтому лишним это условие кажется ровно до того дня, когда
  // появится третий. Параметр, который подпись просит и не использует, — обещание, которого функция
  // не даёт: следующий читатель решит, что она защищена сама, и будет прав только по совпадению.
  const items = await tx.orderItem.findMany({
    where: { orderId, order: { orgId } },
    select: { ...lineSelect, serviceId: true, bundleGroupId: true, bundleId: true },
    orderBy: { id: 'asc' },
  });

  // Строка комплекса без ссылки на него — наследие, пересчитать нечем. Проверяем ДО чтения цен:
  // отказ не должен зависеть от того, успели мы что-то прочитать или нет.
  for (const it of items) {
    if (!it.openPrice && it.bundleGroupId && !it.bundleId) {
      throw badRequestWithCode(
        `Строка «${it.service.name}» пришла из комплекса, заведённого до появления ссылки на него. ` +
          `Пересчитать её по другому классу нечем: удалите комплекс из заказа и добавьте заново.`,
        ORDER_CODES.REPRICE_LEGACY_BUNDLE_LINE,
      );
    }
  }

  // ВЕСЬ ПРАЙС ЧИТАЕТСЯ ОДНИМ ЗАПРОСОМ НА СЕМЕЙСТВО, а не по строке за раз.
  //
  // READ COMMITTED даёт каждому оператору свежий снимок, поэтому чтение по одной цене на строку
  // означало вот что: правка прайса, закоммитившаяся посреди цикла, досталась бы поздним строкам и
  // не досталась ранним. Один заказ, посчитанный по двум версиям прайса, — тот же дефект, ради
  // которого заводился снимок класса, только внутри одной операции. Один оператор — один снимок.
  //
  // Семейства (услуги и комплексы) читаются двумя запросами, и это не дыра: их правят разные
  // маршруты в разных транзакциях, одного коммита, меняющего оба прайса сразу, не существует.
  const plainIds = [...new Set(items.filter((i) => !i.openPrice && !i.bundleGroupId).map((i) => i.serviceId))];
  const bundlePairs = items
    .filter((i) => !i.openPrice && i.bundleGroupId && i.bundleId)
    .map((i) => ({ bundleId: i.bundleId!, serviceId: i.serviceId }));

  const plainRows = plainIds.length
    ? await tx.servicePrice.findMany({
        where: { vehicleClass: toClass, serviceId: { in: plainIds } },
        select: { serviceId: true, price: true },
      })
    : [];
  const plainPrice = new Map(plainRows.map((r) => [r.serviceId, r.price]));

  const bundleRows = bundlePairs.length
    ? await tx.serviceBundleItemPrice.findMany({
        where: { vehicleClass: toClass, bundleItem: { OR: bundlePairs } },
        select: { amount: true, bundleItem: { select: { bundleId: true, serviceId: true } } },
      })
    : [];
  const bundlePrice = new Map(bundleRows.map((r) => [`${r.bundleItem.bundleId}:${r.bundleItem.serviceId}`, r.amount]));

  const missing: string[] = [];
  const lines: RepriceLine[] = [];

  for (const it of items) {
    // Открытая цена от класса не зависит: её назвал человек, глядя на машину. Читаем СНИМОК на
    // строке (`it.openPrice`), не `service.openPrice` — флаг услуги изменяемый и живёт отдельно от
    // истории; строка, заведённая как открытая, обязана остаться открытой даже если услугу потом
    // переключили на фиксированную цену.
    if (it.openPrice) {
      lines.push(priceLine(it));
      continue;
    }

    // Строка комплекса ценится СВОИМ прайсом (`ServiceBundleItemPrice`), не обычным: в этом смысл
    // комплекса. Найти его можно только по ссылке — снимок имени для этого не годится.
    const next = it.bundleGroupId
      ? (bundlePrice.get(`${it.bundleId}:${it.serviceId}`) ?? null)
      : (plainPrice.get(it.serviceId) ?? null);

    if (!next) {
      missing.push(it.service.name);
      continue;
    }
    lines.push(priceLine(it, next));
  }

  const sum = (pick: (l: RepriceLine) => string) =>
    lines.reduce((acc, l) => acc.add(new Prisma.Decimal(pick(l)).mul(l.qty)), new Prisma.Decimal(0)).toFixed(2);

  return { lines, itemsTotal: sum((l) => l.price), newItemsTotal: sum((l) => l.newPrice), missing };
}
