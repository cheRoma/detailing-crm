'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiGet, apiSend } from '@/lib/api';
import { discountInput, formString } from '@/lib/form-data';
import { getOrderExpenses, type OrderExpenses } from '@/lib/expenses';
import type { MasterCorrectionPreview, OrderStatus } from '@/lib/orders';
import type { VehicleClass } from '@/lib/references';
import type { IncludedWashStage } from '@/lib/service-types';
import { checkoutAction } from '../../calendar/booking-actions';

/**
 * Same shape as the act screen's actions: revalidate on success, bounce back with the API's words.
 *
 * BOTH paths are revalidated because these actions now have two homes. They are fired from the card
 * and from the drawer on the list, and the list is where the consequence shows: move an order to
 * «Готов» in the drawer and its row's next step, its status pill and the shop's chip counts are all
 * stale until `/orders` is rebuilt. Revalidating only the card would leave the admin looking at a
 * screen that disagrees with the click they just made.
 *
 * The error path still lands on the full card. An API refusal («нужен акт», «доп-согласование») is
 * something to read and act on, not to squint at in a panel — and the card is where the acts are.
 */
async function run(orderId: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) redirect(`/orders/${orderId}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidateOrderScreens(orderId);
}

/**
 * Экраны, которые читают ЭТОТ заказ. Один список на всех, кто его меняет: `run()` и действия, которые
 * возвращают ошибку вместо перехода. Разъедься эти списки — и один и тот же заказ показывался бы
 * по-разному в зависимости от того, какой кнопкой его тронули.
 */
function revalidateOrderScreens(orderId: string): void {
  revalidatePath(`/orders/${orderId}`);
  revalidatePath('/orders');
  revalidatePath('/today');
  // …and the client base, because a client's panel is BUILT OUT OF ORDERS: «Заказов», «Оформлено»,
  // the history list. Take a payment here and leave `/clients` unrevalidated, and an admin who walks
  // back to a client they had already opened is served the router's cached panel — one that still
  // shows the debt they have just collected. A screen that disagrees with the click you made a
  // minute ago is worse than a slow one.
  revalidatePath('/clients');
  // …и календарь, потому что плитка записи теперь ГОВОРИТ ПРО ДЕНЬГИ: полоса слева красится состоянием
  // оплаты заказа, а скидка меняет то, считается ли он оплаченным.
  //
  // Строка ОБЪЯВЛЯЕТ ЗАВИСИМОСТЬ, а не чинит поломку, и это проверено: со снятой строкой e2e
  // «оплата в карточке заказа перекрашивает плитку календаря» всё равно проходит — календарь
  // динамический (читает куку сессии), а любая ревалидация из серверного действия и так сбрасывает
  // клиентский кэш целиком. Оставлена потому, что список здесь — перечень экранов, которые читают
  // этот заказ; календарь стал одним из них, и молчать об этом означало бы держаться на побочном
  // эффекте соседней строки.
  revalidatePath('/calendar');
}


export async function deleteOrder(orderId: string): Promise<void> {
  await run(orderId, () => apiSend(`/orders/${orderId}`, 'DELETE'));
  redirect('/orders');
}

export async function changeStatus(orderId: string, status: OrderStatus): Promise<void> {
  await run(orderId, () => apiSend(`/orders/${orderId}/status`, 'PATCH', { status }));
}

/**
 * Hand the car back. No materials override and no photos — norms drive the write-off (a MASTER may
 * not override materials anyway) and photos are the act's job. The API claims the order atomically
 * (from READY, or from NEW/IN_PROGRESS when it is paid in full — decided under the order's row
 * lock), runs the acceptance-act gate (which may refuse with «нужен акт / доп-согласование»), writes
 * off stock, and freezes payroll rates. Its refusal is the product, so it surfaces verbatim.
 */
export async function deliver(orderId: string): Promise<void> {
  await run(orderId, () => apiSend(`/orders/${orderId}/deliver`, 'POST', {}));
}

export async function markIncludedWash(orderId: string, stage: IncludedWashStage, masterId: string, expectedWashServiceId: string) {
  if (!expectedWashServiceId) {
    revalidatePath(`/orders/${orderId}`);
    return { error: 'Работа не записана. Обновите карточку и выберите исполнителя заново.' };
  }
  try {
    await apiSend(`/orders/${encodeURIComponent(orderId)}/included-washes/${encodeURIComponent(stage)}`, 'PUT', {
      masterId, expectedWashServiceId,
    });
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status < 500) revalidatePath(`/orders/${orderId}`);
    return { error: e.message };
  }
  // A replay returns the same fact. Render the whole card from GET, including the other stage.
  revalidatePath(`/orders/${orderId}`);
}

/**
 * «Оформление» — про деньги и исполнителя. Заметка визита уехала отсюда в свою секцию (и в свой
 * маршрут), и НЕ должна тут остаться даже в виде `form.get('comment')`: поля в форме больше нет,
 * `?? ''` прислал бы пустую строку и стирал бы заметку при каждом сохранении скидки.
 */
export async function updateOrder(orderId: string, form: FormData): Promise<{ error: string } | void> {
  const master = form.get('masterId');
  const prevPercent = formString(form.get('prevPercent'));
  const discount = discountInput(form, formString(form.get('prevDiscount'), '0'), prevPercent === '' ? null : Number(prevPercent));
  if (form.has('deliveredRemaining')) {
    const result = await applyDeliveredDiscount(orderId, discount, Number(formString(form.get('prevDiscount'))),
      Number(formString(form.get('deliveredRemaining'))));
    if (result) redirect(`/orders/${orderId}?error=${encodeURIComponent(result.error)}`);
    redirect(`/orders/${orderId}?saved=discount`);
  }
  const body = { masterId: master ? formString(master) : null, ...discount };
  try {
    await apiSend(`/orders/${orderId}`, 'PATCH', body);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateOrderScreens(orderId);
  // The save used to re-render in silence, with the same number still in the field, and the staff
  // could not tell whether the discount had been applied. The card now says so — and it says it
  // from the order it reloads, not from this request: the banner names the total the API holds.
  const discountChanged = Object.keys(discount).length > 0;
  redirect(`/orders/${orderId}?saved=${discountChanged ? 'discount' : 'order'}`);
}

export async function applyDeliveredDiscount(orderId: string, discount: ReturnType<typeof discountInput>, expectedDiscount: number, expectedRemaining: number) {
  try {
    await apiSend(`/orders/${encodeURIComponent(orderId)}/delivered-discount`, 'PUT', {
      ...discount, expectedDiscount, expectedRemaining,
    });
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    revalidatePath(`/orders/${orderId}`);
    return { error: e.message };
  }
  revalidateOrderScreens(orderId);
  revalidatePath(`/orders/${orderId}/print`);
}

/**
 * Заметка визита из карточки заказа. Отдельный маршрут: он открыт мастеру и не заморожен выдачей, в
 * отличие от `PATCH /orders/:id`, который правит деньги и состав работ. API сам кладёт её в дом
 * визита — в бронь, если заказ открыт из записи, — поэтому календарь показывает то же самое.
 *
 * ОШИБКА ВОЗВРАЩАЕТСЯ, А НЕ УВОДИТ СО СТРАНИЦЫ — как и у `appendItems` ниже. Раньше это шло через
 * общий `run()` и `redirect(...?error=…)` при отказе API: страница перемонтировалась, набранный текст
 * терялся, а если админ успевал уйти со страницы (например, в календарь) ДО ответа, навигация браузера
 * обрывала ещё летящий запрос — заметка не сохранялась вовсе, молча (PR #170). Клиентский компонент
 * (`record-notes.tsx`) теперь сам решает, когда пускать со страницы, и сам показывает отказ рядом с полем.
 */
export async function setOrderComment(
  orderId: string,
  comment: string,
): Promise<{ error: string } | { comment: string }> {
  let saved: { comment: string | null };
  try {
    saved = await apiSend<{ comment: string | null }>(`/orders/${orderId}/comment`, 'PATCH', { comment });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateOrderScreens(orderId);
  // What the API STORED (trimmed; blank → null), not what was typed: the screen confirms that.
  return { comment: saved.comment ?? '' };
}

export async function recordPayment(orderId: string, body: { amount: number; method: string; bonus?: string }, key: string) {
  if (!key) return { error: 'Обновите страницу и проверьте список оплат.' };
  if (body.bonus) {
    if (body.method !== 'CASH' && body.method !== 'CARD') return { error: 'Для совместной оплаты выберите наличные или карту.' };
    return await checkoutAction(orderId, {
      cash: body.method === 'CASH' ? body.amount : 0, card: body.method === 'CARD' ? body.amount : 0,
      bonus: body.bonus, deliver: false,
    }, key) ?? null;
  }
  try {
    await apiSend(`/orders/${orderId}/payments`, 'POST', body, { idempotencyKey: key });
  } catch (e) {
    if (e instanceof ApiError) {
      revalidateOrderScreens(orderId);
      return { error: e.message };
    }
    throw e;
  }
  revalidateOrderScreens(orderId);
  return null;
}

export async function voidOrderPayment(orderId: string, paymentId: string, reason: string) {
  try {
    await apiSend(`/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}/void`, 'POST', { reason });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateOrderScreens(orderId);
  revalidatePath('/dashboard');
  revalidatePath(`/orders/${orderId}/print`);
  return null;
}

function correctionPath(orderId: string, itemId: string) {
  return `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/master-correction`;
}

export async function previewMasterCorrection(orderId: string, itemId: string, fromUserId: string | null, toUserId: string) {
  try {
    return { preview: await apiSend<MasterCorrectionPreview>(`${correctionPath(orderId, itemId)}/preview`, 'POST', { fromUserId, toUserId }) };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.code === 'ORDERS_MASTER_CORRECTION_STALE' || e.code === 'ORDERS_MASTER_NOT_FOUND') revalidateOrderScreens(orderId);
      return { error: e.message };
    }
    throw e;
  }
}

export async function confirmMasterCorrection(orderId: string, itemId: string, body: {
  fromUserId: string | null; toUserId: string; previewToken: string; reason: string;
}, key: string) {
  try {
    await apiSend(correctionPath(orderId, itemId), 'POST', body, { idempotencyKey: key });
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) {
      revalidateOrderScreens(orderId);
      return { error: e.message };
    }
    throw e;
  }
  revalidateOrderScreens(orderId);
  revalidatePath('/dashboard');
  revalidatePath('/staff/[id]', 'page');
  revalidatePath('/me');
  return null;
}

/** Set the participants and shares of one line on an open order. */
export async function setItemMasters(
  orderId: string,
  itemId: string,
  masters: Array<{ userId: string; sharePct: number }>,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/orders/${orderId}/items/${itemId}/masters`, 'PUT', { masters });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/orders/${orderId}`);
}

/** One line of a reprice preview or result — Fixed-2 money, as strings, straight from the API. */
export interface RepriceLine {
  itemId: string;
  serviceName: string;
  qty: number;
  price: string;
  newPrice: string;
  openPrice: boolean;
}

export interface RepriceResult {
  lines: RepriceLine[];
  itemsTotal: string;
  newItemsTotal: string;
  /** Услуги без цены для нового класса. Непусто ⇒ подтвердить нельзя. */
  missing: string[];
}

/**
 * Что станет с ценами заказа при переходе на другой класс — ничего не пишет. `blocked` называет
 * причину, по которой подтвердить всё равно нельзя (выдан / есть деньги / отправленный счёт), даже
 * если сами цены посчитались: экран должен узнать правило ОТСЮДА, а не из 400 на подтверждении.
 */
export async function previewVehicleClassAction(
  orderId: string,
  vehicleClass: VehicleClass,
): Promise<(RepriceResult & { blocked: string | null }) | { error: string }> {
  try {
    return await apiGet<RepriceResult & { blocked: string | null }>(
      `/orders/${orderId}/reprice-preview?vehicleClass=${vehicleClass}`,
    );
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

/**
 * Применяет пересчёт — атомарно правит класс машины, снимок заказа и цены строк (см. `PATCH
 * /orders/:id/vehicle-class`). Возвращает тот же результат, что и превью, чтобы «Подтвердить» могло
 * показать финальные суммы без второго похода за превью.
 */
export async function changeVehicleClassAction(
  orderId: string,
  vehicleClass: VehicleClass,
  discountReason?: string,
): Promise<RepriceResult | { error: string; code?: string }> {
  try {
    const result = await apiSend<RepriceResult>(`/orders/${orderId}/vehicle-class`, 'PATCH', { vehicleClass, discountReason });
    // И карточку заказа, и календарь: смена класса правит саму машину, а её класс читает и бронь.
    revalidatePath(`/orders/${orderId}`);
    revalidatePath('/orders');
    revalidatePath('/calendar');
    return result;
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message, code: e.code };
    throw e;
  }
}

/**
 * Работы, о которых договорились уже после открытия заказа. Путь АДДИТИВНЫЙ: он только увеличивает
 * счёт, поэтому законен и после предоплаты — в отличие от `PATCH /orders/:id`, который умеет убавлять и
 * потому заморожен, едва пришли деньги.
 *
 * ОШИБКА ВОЗВРАЩАЕТСЯ, А НЕ УВОДИТ СО СТРАНИЦЫ, и это не стилистика. Общий `run()` на отказ API делает
 * `redirect(...?error=…)`; страница перемонтировалась бы, и набранные строки исчезли — админ, услышавший
 * «машину только что выдали», начинал бы набирать заново. Поэтому форма получает текст отказа и держит
 * своё состояние, как это делает редактор мастеров рядом.
 */
export async function appendItems(
  orderId: string,
  items: Array<{ serviceId: string; qty: number; price?: number; masterId?: string }>,
  idempotencyKey?: string,
  discountReason?: string,
): Promise<{ error: string; code?: string } | void> {
  try {
    await apiSend(`/orders/${orderId}/items`, 'POST', { items, discountReason }, { idempotencyKey });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message, code: e.code };
    throw e;
  }
  revalidateOrderScreens(orderId);
}

/** То же для целого комплекса: сервер сам разложит его на составляющие по классу кузова заказа. */
export async function appendComplex(
  orderId: string,
  bundleId: string,
  idempotencyKey?: string,
  discountReason?: string,
): Promise<{ error: string; code?: string } | void> {
  try {
    await apiSend(`/orders/${orderId}/complex`, 'POST', { bundleId, discountReason }, { idempotencyKey });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message, code: e.code };
    throw e;
  }
  revalidateOrderScreens(orderId);
}

/** Replace the order's «Расходы» wholesale (owner only). Empty list = back to the automatic split. */
export async function saveExpensesAction(
  orderId: string,
  rows: Array<{ kind: 'PAY' | 'FILM' | 'OTHER'; userId: string | null; amount: number; note: string | null }>,
  expectedRowIds: string[],
): Promise<{ saved: OrderExpenses } | { conflict: OrderExpenses } | { error: string }> {
  try {
    const saved = await apiSend<OrderExpenses>(`/orders/${orderId}/expenses`, 'PUT', { rows, expectedRowIds });
    revalidatePath(`/orders/${orderId}`);
    return { saved };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'ORDERS_EXPENSES_CHANGED') {
      const conflict = await getOrderExpenses(orderId);
      revalidatePath(`/orders/${orderId}`);
      return { conflict };
    }
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}
