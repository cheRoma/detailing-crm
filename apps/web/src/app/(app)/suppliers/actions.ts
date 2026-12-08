'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

/**
 * Поставщики: завести, переименовать, юрлица, оплата.
 *
 * Ошибка ВОЗВРАЩАЕТСЯ `{ error }`, а не уводит редиректом: всё это — листы поверх экрана, и редирект
 * закрыл бы лист вместе с набранным. Отказ API печатается как есть (он уже переведён в `lib/api.ts`).
 *
 * Денег здесь не считают: сумма оплаты приходит уже разобранной (`parseMoneyInput` в листе), долг
 * пересчитывает API.
 */

export interface SupplierInput {
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active?: boolean;
}

export interface LegalEntityInput {
  legalName: string;
  inn: string | null;
  kpp: string | null;
  address: string | null;
  paymentTerms: string | null;
  active?: boolean;
}

async function send(path: string, method: 'POST' | 'PATCH', body: unknown): Promise<{ error: string } | void> {
  try {
    await apiSend(path, method, body);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

function revalidateSupplier(id?: string) {
  revalidatePath('/suppliers');
  if (id) revalidatePath(`/suppliers/${id}`);
  // Список поставщиков и их юрлиц читает и форма прихода на складе.
  revalidatePath('/stock');
}

export async function createSupplierAction(input: SupplierInput): Promise<{ error: string } | void> {
  // `active` у нового не шлём: DTO создания его не знает, а новый поставщик всегда в работе.
  const { name, contactPerson, phone, email, notes } = input;
  const failed = await send('/suppliers', 'POST', { name, contactPerson, phone, email, notes });
  if (failed) return failed;
  revalidateSupplier();
}

export async function updateSupplierAction(id: string, input: SupplierInput): Promise<{ error: string } | void> {
  const failed = await send(`/suppliers/${encodeURIComponent(id)}`, 'PATCH', input);
  if (failed) return failed;
  revalidateSupplier(id);
}

export async function addLegalEntityAction(
  supplierId: string,
  input: LegalEntityInput,
): Promise<{ error: string } | void> {
  const { legalName, inn, kpp, address, paymentTerms } = input;
  const failed = await send(`/suppliers/${encodeURIComponent(supplierId)}/legal-entities`, 'POST', {
    legalName,
    inn,
    kpp,
    address,
    paymentTerms,
  });
  if (failed) return failed;
  revalidateSupplier(supplierId);
}

export async function updateLegalEntityAction(
  supplierId: string,
  leId: string,
  input: LegalEntityInput,
): Promise<{ error: string } | void> {
  const failed = await send(
    `/suppliers/${encodeURIComponent(supplierId)}/legal-entities/${encodeURIComponent(leId)}`,
    'PATCH',
    input,
  );
  if (failed) return failed;
  revalidateSupplier(supplierId);
}

/**
 * Оплата поставщику — аддитивная: слепой повтор был бы второй оплатой. Поэтому у неё ключ ПОПЫТКИ
 * (`idempotencyKey`), который рождает лист и не меняет, пока человек повторяет ту же сумму тем же
 * способом (`AttemptKeys`, как «Добавить работы» в заказе).
 *
 * Сервер на повтор уже записанного ключа отвечает 409 (уникальность `(orgId, idempotencyKey)` в
 * `supplier_payments` — других уникальных ключей у этой таблицы нет, так что 409 здесь означает ровно
 * «такая попытка уже записана»). Для человека это УСПЕХ, а не ошибка: связь оборвалась после записи,
 * он нажал ещё раз — оплата одна, и экран обязан сказать именно это, а не «не получилось».
 */
export async function addSupplierPaymentAction(
  supplierId: string,
  input: { amount: number; method: string; note: string | null; idempotencyKey: string },
): Promise<{ error: string } | { replayed: boolean }> {
  try {
    await apiSend(`/suppliers/${encodeURIComponent(supplierId)}/payments`, 'POST', {
      amount: input.amount,
      method: input.method,
      idempotencyKey: input.idempotencyKey,
      ...(input.note ? { note: input.note } : {}),
    });
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      revalidateSupplier(supplierId);
      return { replayed: true };
    }
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateSupplier(supplierId);
  return { replayed: false };
}
