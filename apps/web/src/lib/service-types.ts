import type { VehicleClass } from './references';

/**
 * Pure service shapes and labels — no `server-only`, no fetch.
 *
 * The sheet that edits a service is a CLIENT component, and it needs the vehicle classes, the section
 * labels and the «which classes have no price» rule. Pulling those out of `lib/services.ts` would drag
 * `server-only` into the browser bundle and take the whole page down with it — which is exactly what it
 * did, and the page rendered nothing at all until this file existed.
 *
 * Same split the calendar already uses: `booking-types.ts` (pure) beside `bookings.ts` (the fetch).
 */

export type Section = 'BODY' | 'INTERIOR';
export type IncludedWashStage = 'INTAKE' | 'HANDBACK';

/** Как студия забирает свою часть с услуги: процентом от цены или фиксированной суммой. */
export type StudioCutKind = 'PCT' | 'FIXED' | 'MASTER_FIXED';

export interface ServicePrice {
  vehicleClass: VehicleClass;
  /** Fixed-2 string, like all money here. Never a float on the way to a person's eyes. */
  price: string;
}

export interface Service {
  id: string;
  name: string;
  category: string | null;
  /** На пост какого типа идёт услуга: WASH (мойка) или DETAILING (детейлинг/прочее). */
  postKind: 'WASH' | 'DETAILING';
  durationMin: number;
  active: boolean;
  includesWrapWashes: boolean;
  includedWashTariffs: { stage: IncludedWashStage }[];
  /**
   * Место услуги в списках выбора: 10, 20, 30… Пусто ⇒ «не принципиально» — такая услуга идёт после
   * пронумерованных, по алфавиту. Никогда не приводить к нулю: ноль означал бы «первая».
   */
  sortOrder: number | null;
  prices: ServicePrice[];
  /**
   * Open-price services skip the five-class price grid entirely: the real number only exists after the
   * master looks at the car (deep stain removal, paint correction on unknown damage). `prices` is empty
   * for these — the API refuses to store both a class price set and an open price on the same service.
   */
  openPrice: boolean;
  /** Fixed-2 string, like every other money field here. Null ⇒ no hint at all («цена по осмотру»). */
  priceFrom: string | null;
  /** Which zones the acceptance act draws for this work. Empty ⇒ none: a mat wash prints no body map. */
  inspectionSections: Section[];
  /** The car may not be handed back on this work without a signed act. */
  requiresDeliveryAct: boolean;
  workWarrantyMonths: number | null;
  materialWarrantyMonths: number | null;
  /**
   * The studio's cut off THIS work: a percent of the price (`PCT`) or a flat sum (`FIXED`). What is
   * left after it is split between the masters by their shares. Required — every service must say how
   * much the studio keeps before the masters are paid.
   */
  masterStudioCutKind: StudioCutKind;
  /** Fixed-2 string, like all money/percent here — the API returns a Decimal, never a bare float. */
  masterStudioCutValue: string;
  /**
   * Telegram Mini App showcase fields — presentation only, no business rule reads them. Each is
   * independently patchable on the API (omit ⇒ leave alone), unlike the price set below.
   */
  showcaseDescription: string | null;
  /** Object storage key of the card image. Opaque here too — the CRM never builds or reads a URL from it. */
  showcaseImageKey: string | null;
  /** Fixed-2 string, like every other money field the API returns — never a bare float. */
  showcasePriceFrom: string | null;
  showcasePriceNote: string | null;
  showcasePopular: boolean;
  /** /zapis: hidden (OFF), straight into the calendar (INSTANT), or a request (REQUEST). */
  onlineBooking: OnlineBookingMode;
  /** Active masters with this skill. 0 on an INSTANT service = clients do not see it on /zapis. */
  onlineMasters: number;
  /**
   * The version the screen read. It goes back with the edit, and the API refuses (409) if the service
   * has moved since — because a PATCH replaces the WHOLE price set, so an edit built on a stale read
   * does not overwrite somebody else's price, it ERASES it.
   */
  updatedAt: string;
  /** Consumption norms, set on a screen of their own (`/stock/norms`). Read-only here. */
  norms: Array<{ materialId: string; qtyNorm: string; material: { name: string; unit: string } }>;
}

/**
 * Every vehicle class the studio prices for — and it is a CLOSED list, not a preference. An order for
 * a car whose class has no price is refused by the API («has no price for vehicle class»), so a missing
 * cell on the price screen is not an omission, it is a car the studio cannot take.
 *
 * The labels and the example cars are the same ones the norms screen uses, on purpose: an admin should
 * not have to learn that «PASSENGER» here and «Легковой» there are the same thing.
 */
export type OnlineBookingMode = 'OFF' | 'INSTANT' | 'REQUEST';

/** The three answers to «what does /zapis do with this service», in the studio's words. */
export const ONLINE_BOOKING_LABELS: Record<OnlineBookingMode, string> = {
  OFF: 'Не показывать',
  INSTANT: 'Сразу в календарь',
  REQUEST: 'Заявка — перезвоним',
};

export const VEHICLE_CLASSES: Array<{ key: VehicleClass; label: string; hint: string }> = [
  { key: 'PASSENGER', label: 'Легковой', hint: 'Rio, Camry, Octavia' },
  { key: 'CROSSOVER', label: 'Кроссовер', hint: 'RAV4, Tucson' },
  { key: 'SUV', label: 'Внедорожник', hint: 'X5, Land Cruiser' },
  { key: 'PICKUP', label: 'Пикап', hint: 'Hilux, Amarok, RAM, F-150' },
  { key: 'VAN', label: 'Минивэн', hint: 'T5, T6, Multivan' },
];

/**
 * Класс кузова словами. ЕДИНСТВЕННЫЙ источник пяти названий: они лежали в трёх копиях (разбор ошибок
 * API, форма машины, прайс), и четвёртая понадобилась плитке календаря. Копии одного словаря совпадают
 * ровно до первой правки.
 *
 * Берёт `string`, а не `VehicleClass`: одному из читателей класс приезжает из текста ошибки API, где он
 * ничем не типизирован. Неизвестное значение возвращается как есть — показать «SUV» лучше, чем пустоту
 * на месте класса машины.
 */
export const vehicleClassLabel = (key: string): string =>
  VEHICLE_CLASSES.find((c) => c.key === key)?.label ?? key;

export const SECTION_LABELS: Record<Section, string> = {
  BODY: 'Кузов',
  INTERIOR: 'Салон',
};

/**
 * The classes this service cannot be sold to. The one fact the price screen exists to surface.
 *
 * An open-price service has no class prices ON PURPOSE — the number is set at booking, not here — so it
 * is never «missing» a price the way a forgotten class-price row is.
 */
export const missingClasses = (service: Service): VehicleClass[] =>
  service.openPrice
    ? []
    : VEHICLE_CLASSES.filter((c) => !service.prices.some((p) => p.vehicleClass === c.key)).map((c) => c.key);

/** «4 ч», «1 ч 30 мин», «45 мин» — how a studio reads a slot, not how a database stores it. */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} мин`;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}

/** «12 мес» → «1 год», «60» → «5 лет». Nobody says «шестьдесят месяцев» out loud. */
export function months(n: number): string {
  if (n % 12 === 0 && n >= 12) {
    const y = n / 12;
    return `${y} ${y === 1 ? 'год' : y < 5 ? 'года' : 'лет'}`;
  }
  return `${n} мес`;
}

/**
 * Активные первыми, затем порядок студии, затем имя. Порядок обязан совпадать с тем, что делает API
 * (`services.service.ts`): админ правит номера на этом экране и должен видеть результат ровно таким,
 * каким его увидит человек в поиске заказа. Два разных порядка на двух экранах — это когда админ
 * ставит номер, смотрит на список и не понимает, сработало ли.
 *
 * `sortOrder ?? Infinity`, а не `?? 0`: пусто значит «в конец», а не «в начало».
 */
export const sortServices = (services: Service[]): Service[] =>
  [...services].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) ||
      a.name.localeCompare(b.name, 'ru'),
  );

/**
 * Цена услуги для машины этого класса — или `null`, если её назвать нечем.
 *
 * Два случая, и оба значат «не готово к отправке», а не «ноль»: у услуги с ОТКРЫТОЙ ценой матрицы
 * классов нет вовсе (сумму называет человек, `typed`), у обычной — цены может не быть для этого класса.
 * Ноль вместо `null` тихо подарил бы клиенту работу.
 *
 * Живёт здесь, а не в форме нового заказа, потому что форм стало две: та же цена показывается, когда
 * работы дописывают в уже открытый заказ.
 */
export function priceForService(
  service: { openPrice: boolean; prices: Array<{ vehicleClass: VehicleClass; price: string }> } | undefined,
  cls: VehicleClass | null,
  typed: string,
): string | null {
  if (!service) return null;
  if (service.openPrice) return typed.trim() ? typed.trim() : null;
  if (!cls) return null;
  return service.prices.find((p) => p.vehicleClass === cls)?.price ?? null;
}
