import 'server-only';
import { apiGet } from './api';

/**
 * Поставщики — у кого студия покупает материалы и сколько им должна. OWNER+ADMIN, как `/suppliers`
 * на API (`@Roles('OWNER', 'ADMIN')` на `SuppliersController`) и как «Склад»: приход вводит тот же
 * человек, что держит накладную, и ему же платить по ней.
 *
 * ДОЛГ ЗДЕСЬ НЕ СЧИТАЕТСЯ. `balance` приходит строкой из `SuppliersService.balance`: сумма строк
 * приходов КАК ВЫСТАВЛЕНЫ (`StockMove.amount`, а не qty × цена — там копейка теряется на каждой фасовке)
 * минус оплаты. Второй подсчёт в вебе разошёлся бы с накладной поставщика ровно там, где сверка и так
 * тяжела, поэтому экран только читает знак и печатает число.
 */

export interface SupplierLegalEntity {
  id: string;
  supplierId: string;
  legalName: string;
  inn: string | null;
  /** У ИП КПП нет — поле пустое, и это не ошибка. */
  kpp: string | null;
  address: string | null;
  paymentTerms: string | null;
  active: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active: boolean;
  legalEntities: SupplierLegalEntity[];
}

export interface SupplierPurchase {
  id: string;
  /** `IN` — приход, `INTAKE_CORRECTION` — поправка прихода (количество и сумма со знаком минус). */
  type: 'IN' | 'INTAKE_CORRECTION';
  /** В единицах расхода материала («л», «шт») — так, как оно лежит на складе. */
  qty: string;
  unitPrice: string;
  /**
   * Строка накладной целиком. `null` только у приходов, записанных до появления колонки, — тогда долг
   * на API берёт `qty × unitPrice`, и экран показывает именно эти два числа, а не своё произведение.
   */
  amount: string | null;
  note: string | null;
  createdAt: string;
  material: { name: string; unit: string };
  legalEntity: { legalName: string } | null;
}

export interface SupplierPayment {
  id: string;
  amount: string;
  method: string;
  paidAt: string;
  note: string | null;
}

export interface SupplierDetail extends Supplier {
  /** «12000.00»; может быть отрицательным — это переплата. */
  balance: string;
  /** Есть приходы (по всей студии) без поставщика — долг по ним не считается нигде. */
  hasUnattributedPurchases: boolean;
  /** Последние 50. */
  recentPurchases: SupplierPurchase[];
  /** Последние 50. */
  recentPayments: SupplierPayment[];
}

/** API отдаёт не больше ста — по имени. */
export const SUPPLIERS_CAP = 100;

/**
 * Первые `SUPPLIERS_CAP` по имени — дальше API не отдаёт (`take: 100`), страниц у маршрута нет. Кому
 * нужен поставщик за краем, ищет его: `q` — подстрока имени или телефона, и под тем же пределом.
 */
export const listSuppliers = (q?: string) =>
  apiGet<Supplier[]>(q ? `/suppliers?q=${encodeURIComponent(q)}` : '/suppliers');

export const getSupplier = (id: string) => apiGet<SupplierDetail>(`/suppliers/${encodeURIComponent(id)}`);
