/**
 * The API speaks English; the studio does not.
 *
 * These messages ARE the product — «Состав работ изменился после согласия клиента» is the whole point
 * of the act, and «нет цены на класс "Внедорожник"» is the reason a car gets turned away at the gate.
 * They must reach the admin, and they must reach him in his own language. This is the presentation
 * layer, so this is where that happens.
 *
 * CODES FIRST. Every API module throws its own errors with a stable machine `code` next to the English
 * `message` (`apps/api/src/common/coded-exception.ts`). The `*_CODE_MESSAGES` dictionaries below are
 * keyed by that code, checked FIRST, and complete by construction — `Record<ActErrorCode, …>` and its
 * siblings fail to compile if a code is left untranslated. The English wording on the other end can
 * change freely without un-translating anything.
 *
 * THE BY-TEXT FALLBACK (`FALLBACK_EXACT`, `FALLBACK_PATTERNS`) exists only for messages that cannot
 * carry a code because our code does not compose them: class-validator (built from DTO decorators at
 * request time), @nestjs/throttler, the Prisma unique-violation filter, and the few framework-level
 * exceptions that have no coded helper. Every entry names its codeless source; an entry whose source
 * starts sending a code should be deleted, not kept "just in case". An unknown message still falls
 * through to the English original: readable, ugly, harmless, and quotable back to us.
 *
 * TWO RULES FOR ADDING A TRANSLATION:
 *   · Say what to DO, not merely what went wrong. «Заказ уже выдан и заморожен» is a fact; «Заказ уже
 *     выдан — изменить его нельзя» is a fact somebody can act on.
 *   · Never invent a consequence the API did not claim. If it says the slot is taken, do not promise
 *     «выберите другое» unless the caller really has that choice. The first lie is the one that teaches
 *     an admin to stop reading these.
 */

// Money in a message is still money, and it is spelled the way it is spelled everywhere else — the same
// «1 000 ₽», the same non-breaking space. An admin comparing a threshold in an error against the discount
// box above it should not have to squint at two spellings of one number.
import { money, plural } from './format';
import { vehicleClassLabel } from './service-types';
import { ActErrorCode, isActErrorCode } from './act-error-codes';
import { OrderErrorCode, isOrderErrorCode } from './order-error-codes';
import { BookingErrorCode, isBookingErrorCode } from './booking-error-codes';
import { PostErrorCode, isPostErrorCode } from './post-error-codes';
import { InvoiceErrorCode, isInvoiceErrorCode } from './invoice-error-codes';
import { MaterialErrorCode, isMaterialErrorCode } from './material-error-codes';
import { PhotoErrorCode, isPhotoErrorCode } from './photo-error-codes';
import { PayrollErrorCode, isPayrollErrorCode } from './payroll-error-codes';
import { AbsenceErrorCode, isAbsenceErrorCode } from './absence-error-codes';
import { AuthErrorCode, isAuthErrorCode } from './auth-error-codes';
import { BranchErrorCode, isBranchErrorCode } from './branch-error-codes';
import { BundleErrorCode, isBundleErrorCode } from './bundle-error-codes';
import { ClientErrorCode, isClientErrorCode } from './client-error-codes';
import { CommonErrorCode, isCommonErrorCode } from './common-error-codes';
import { ReportErrorCode, isReportErrorCode } from './report-error-codes';
import { ServiceErrorCode, isServiceErrorCode } from './service-error-codes';
import { SmartgateErrorCode, isSmartgateErrorCode } from './smartgate-error-codes';
import { SupplierErrorCode, isSupplierErrorCode } from './supplier-error-codes';
import { UserErrorCode, isUserErrorCode } from './user-error-codes';
import { VehicleErrorCode, isVehicleErrorCode } from './vehicle-error-codes';

/**
 * Codeless messages matched verbatim. Only framework/library text and the few throws that have no coded
 * helper — everything our services throw by hand goes through a `*_CODE_MESSAGES` map instead.
 */
const FALLBACK_EXACT: Record<string, string> = {
  // @nestjs/throttler, the storefront/public-form limit (`throttle/throttle.module.ts` errorMessage).
  'ThrottlerException: Too Many Requests': 'Слишком много запросов подряд — подождите минуту и повторите',
  // 422 from `common/idempotency.ts` — UnprocessableEntityException has no coded helper.
  'Idempotency-Key was already used for a different request':
    'Этот повтор не совпадает с исходным запросом — обновите страницу, проверьте список работ и добавьте заново',
  // Bare NotFoundException in `telegram/telegram.service.ts` (linkUrlForUser); every other thrower is coded.
  'User not found': 'Сотрудник не найден',
  // Bare BadRequestException in `telegram/telegram.service.ts` (linkUrlForUser).
  'Telegram linking is not configured': 'Телеграм-бот не настроен на этом стенде',
};

/**
 * The codes `apps/api/src/acts/act-error-codes.ts` sends. `translate()` checks this FIRST — a code, if
 * present, always wins over the by-text fallback — so an acts throw translates the same regardless of how its
 * English wording is phrased. `Record<ActErrorCode, …>` means TypeScript itself refuses to compile this
 * object while a code from `ACT_ERROR_CODES` has no entry here.
 *
 * A value is a function only where the English carries a piece of data the code alone does not (the
 * zone name), keyed by code instead of by regex so it cannot collide with an unrelated "Unknown zone '…'" from some other module.
 */
const ACT_CODE_MESSAGES: Record<ActErrorCode, string | ((message: string) => string)> = {
  ACTS_ORDER_FROZEN: 'Заказ уже выдан — изменить его нельзя',
  ACTS_INTAKE_ALREADY_FINALIZED: 'Акт приёма уже есть — оформите доп-согласование',
  ACTS_ADDENDUM_NEEDS_INTAKE: 'Сначала нужен финализированный акт приёма',
  ACTS_DRAFT_ALREADY_OPEN: 'По этому заказу уже открыт черновик акта',
  ACTS_UNKNOWN_ZONE: (message) => {
    const m = message.match(/^Unknown zone '(.+)' for section (\w+)$/);
    return m ? `Зона «${m[1]}» не относится к этой секции` : message;
  },
  ACTS_DEFECT_NOT_FOUND: 'Дефект не найден',
  ACTS_DEFECT_HAS_MEDIA: 'Сначала открепите фото и видео от дефекта',
  ACTS_DRAFT_HAS_MEDIA: 'Сначала открепите фото и видео от черновика',
  ACTS_ACT_NOT_FOUND: 'Акт не найден',
  ACTS_ALREADY_FINALIZED: 'Акт уже финализирован',
  ACTS_NO_WORK: 'В заказе нет ни одной работы — нечего фиксировать',
  ACTS_ALREADY_SIGNED: 'Акт уже подписан',
  ACTS_CLIENT_REFUSED: 'Клиент отказался от этого акта — подписать его нельзя',
  ACTS_SIGNATURE_MEDIA_NOT_FOUND: 'Фотография подписи не найдена в этом заказе',
  ACTS_ORDER_NOT_FOUND: 'Заказ не найден',
  ACTS_HANDBACK_REQUIRED: 'Для этих работ перед выдачей нужен акт выдачи',
  ACTS_CONSENT_REQUIRED: 'Перед выдачей нужен акт приёмки',
  ACTS_CONSENT_STALE: 'Состав работ изменился после согласия клиента. Оформите доп-согласование перед выдачей.',
  ACTS_FINALIZED_IMMUTABLE: 'Акт финализирован — его содержимое неизменяемо',
  ACTS_FINALIZE_BEFORE_OUTCOME: 'Сначала финализируйте акт',
  ACTS_NO_FILE_UPLOADED: 'Файл не выбран',
};

/** A throw whose English (or already-Russian) `message` needs no rewriting — the code alone identifies it. */
const same = (message: string): string => message;

/**
 * The codes `apps/api/src/orders/order-error-codes.ts` sends — same shape as `ACT_CODE_MESSAGES` above.
 * Several orders throws are already Russian in the API (written directly rather than translated here),
 * so their entry is `same`: the code routes them here, but there is nothing to rewrite.
 * `ORDERS_NO_PRICE_FOR_CLASS` and `ORDERS_DISCOUNT_NEEDS_OWNER` pull the data out of the English message.
 */
const ORDER_CODE_MESSAGES: Record<OrderErrorCode, string | ((message: string) => string)> = {
  ORDERS_NOT_FOUND: 'Заказ не найден',
  ORDERS_DELIVERED_FROZEN: 'Заказ уже выдан — изменить его нельзя',
  ORDERS_EXPENSE_PAY_NEEDS_USER: 'В строке «Зарплата» выберите сотрудника.',
  ORDERS_EXPENSE_USER_ON_NON_PAY: 'Сотрудник указывается только у зарплаты — у плёнки и прочего его нет.',
  ORDERS_EXPENSE_DUPLICATE_PAY: 'У одного сотрудника — одна строка зарплаты. Сложите суммы в одну.',
  ORDERS_EXPENSE_USER_NOT_FOUND: 'Такого сотрудника нет — обновите страницу.',
  ORDERS_EXPENSES_PERIOD_CLOSED: 'Неделя этого заказа уже сведена — расходы поменять нельзя.',
  ORDERS_EXPENSES_CHANGED: 'Расходы изменились. Сверьте сохранённые строки со своим черновиком.',
  // API говорит по-русски и называет причину («Заказ нельзя удалить: по заказу есть оплата») — несём как есть.
  ORDERS_NOT_DELETABLE: (message) => message,
  ORDERS_DELETE_RETRY: 'Заказ сейчас меняют — обновите страницу и повторите.',
  // Two call sites, two English wordings for the same freeze — see the comment on the API throw.
  ORDERS_PAYMENTS_FREEZE: (message) =>
    message.includes('Use POST')
      ? 'По заказу уже прошла оплата — работы, скидку и способ расчёта менять нельзя. Добавить работы можно: счёт вырастет, клиент доплатит.'
      : 'По заказу уже прошла оплата — работы, скидку и способ расчёта менять нельзя',
  ORDERS_SENT_INVOICE: 'Заказ уже в отправленном счёте — отмените счёт и выставьте новый или оформите отдельный заказ',
  ORDERS_VISIT_ITEMS_REBUILD: 'В заказе работы нескольких записей визита — дописывайте работы, а не заменяйте весь список',
  ORDERS_INCLUDED_WASH_UNAVAILABLE: (message) => message.replace(
    /для класса ([A-Z]+) в прайсе\.$/, (_, key: string) => `для класса «${vehicleClassLabel(key)}» в прайсе.`,
  ),
  ORDERS_INCLUDED_WASH_TAKEN: same,
  ORDERS_INCLUDED_WASH_LOCKED: same,
  ORDERS_BOOKING_NOT_FOUND: 'Запись не найдена',
  ORDERS_BOOKING_NOT_ARRIVED: 'Заказ открывается, когда машина приехала — отметьте «Прибыл»',
  ORDERS_BOOKING_HAS_ORDER: 'По этой записи заказ уже открыт',
  ORDERS_BOOKING_NO_CLIENT: same,
  ORDERS_BOOKING_NO_VEHICLE: same,
  ORDERS_OPEN_PRICE_REQUIRED: same,
  ORDERS_CLIENT_OR_VEHICLE_NOT_FOUND: 'Клиент или машина не найдены',
  ORDERS_VEHICLE_WRONG_CLIENT: 'Эта машина принадлежит другому клиенту',
  ORDERS_MASTER_NOT_FOUND: 'Мастер не найден',
  ORDERS_MASTER_CORRECTION_INVALID: (message) => message,
  ORDERS_MASTER_CORRECTION_STALE: (message) => message,
  ORDERS_MASTER_CORRECTION_CLOSED: (message) => message,
  ORDERS_MASTER_CORRECTION_RATE_MISSING: (message) => message,
  ORDERS_NEEDS_ITEM: 'В заказе должна быть хотя бы одна работа',
  ORDERS_CLIENT_NOT_FOUND: 'Клиент не найден',
  ORDERS_CLIENT_REF_INVALID: 'Выберите клиента из базы или заполните нового',
  ORDERS_CLIENT_PHONE_DUPLICATE: 'Клиент с таким телефоном уже есть — выберите его вместо создания нового',
  ORDERS_VEHICLE_NOT_FOUND: 'Машина не найдена',
  ORDERS_VEHICLE_REF_INVALID: 'Выберите машину из гаража или заполните новую',
  ORDERS_VEHICLE_CLASS_LOCKED_BY_PAYMENTS: same,
  ORDERS_VEHICLE_CLASS_UNCHANGED: same,
  ORDERS_VEHICLE_CLASS_MISSING_PRICES: same,
  ORDERS_BUNDLE_NOT_FOUND: 'Комплекс не найден',
  ORDERS_BUNDLE_EMPTY: same,
  ORDERS_BUNDLE_OPEN_PRICE_SERVICE: same,
  ORDERS_BUNDLE_COMPONENT_NO_PRICE: same,
  ORDERS_SERVICE_NOT_FOUND: 'Услуга не найдена',
  ORDERS_ITEM_MASTER_NOT_FOUND: 'Мастер на этой работе не найден',
  ORDERS_OPEN_PRICE_MUST_BE_POSITIVE: same,
  ORDERS_PRICE_NOT_MANUAL: same,
  // The vehicle class is the point of the sentence.
  ORDERS_NO_PRICE_FOR_CLASS: (message) => {
    const m = message.match(/^Service ([\s\S]+) has no price for vehicle class (PASSENGER|CROSSOVER|SUV|PICKUP|VAN)$/);
    return m ? `Для услуги «${m[1]}» не задана цена на класс «${vehicleClassLabel(m[2])}» — задайте её в «Услугах»` : message;
  },
  ORDERS_SERVICE_NOT_ACTIVE: 'Услуга не найдена или убрана в архив',
  ORDERS_COMPANY_ACCOUNT_REQUIRES_COMPANY: 'Оплата по счёту возможна только для юрлица',
  // The threshold is the useful half of the sentence.
  ORDERS_DISCOUNT_REASON_REQUIRED: 'Укажите причину разовой скидки и сохраните ещё раз.',
  ORDERS_DISCOUNT_DEBT_CHANGED: 'Заказ изменился. Проверьте текущий остаток перед сохранением.',
  ORDERS_DISCOUNT_DEBT_LIMIT: 'Скидку можно увеличить только в пределах оставшегося долга.',
  ORDERS_DISCOUNT_PAY_CLOSED: 'Скидка не сохранена: процент от прибыли по этому заказу уже вошёл в зарплатный свод.',
  ORDERS_DISCOUNT_NEEDS_OWNER: (message) => {
    const m = message.match(/^Discounts above (\d+(?:\.\d+)?) require owner approval$/);
    return m ? `Скидку больше ${money(m[1])} может дать только владелец` : message;
  },
  ORDERS_STATUS_CONCURRENT_RETRY: 'Статус заказа только что изменил кто-то ещё — попробуйте снова',
  ORDERS_MATERIAL_OVERRIDE_FORBIDDEN: 'Списание материалов вручную доступно только владельцу и администратору',
  ORDERS_NOT_READY_TO_DELIVER: 'Машину можно выдать только из статуса «Готов»',
  ORDERS_NOT_PAID_TO_DELIVER: 'Заказ не готов и не оплачен целиком — выдать нельзя. Примите оплату или отметьте «Готов».',
  ORDERS_MATERIAL_NOT_FOUND: 'Материал не найден',
  ORDERS_COMPANY_ACCOUNT_PAYS_BY_INVOICE: 'Заказ юрлица закрывается счётом — принять оплату здесь нельзя',
  ORDERS_PAYMENT_EXCEEDS_BALANCE: 'Сумма больше остатка по заказу',
  ORDERS_CHECKOUT_EMPTY: 'Введите сумму или нажмите «Выдать»',
  ORDERS_ITEM_NOT_FOUND: 'Работа не найдена в этом заказе',
  ORDERS_DUPLICATE_PARTICIPANT: 'Один и тот же мастер добавлен дважды',
  ORDERS_SHARES_NOT_100: 'Доли мастеров должны в сумме давать 100 %',
  ORDERS_ILLEGAL_STATUS_TRANSITION: 'Так статус заказа менять нельзя',
  ORDERS_REPRICE_LEGACY_BUNDLE_LINE: same,
  ORDERS_STOCK_ACCOUNTING_OFF: 'Учёт расхода выключен — материалы при выдаче не списываются. Обновите страницу.',
};

/**
 * The codes `apps/api/src/bookings/booking-error-codes.ts` sends — same shape as `ORDER_CODE_MESSAGES`
 * above. `same` = the API text is already Russian. `CONFIRM_REQUIRES_ASSIGNMENT` and `CLIENT_REQUIRED`
 * follow the current, narrower API wording (`Assign client, post and time before confirming` dropped
 * "vehicle", `clientId is required to schedule a booking` names only the client).
 */
const BOOKING_CODE_MESSAGES: Record<BookingErrorCode, string | ((message: string) => string)> = {
  BOOKINGS_NOT_FOUND: 'Запись не найдена',
  BOOKINGS_POST_NOT_FOUND: 'Пост не найден',
  BOOKINGS_BRANCH_MISMATCH: 'Пост находится в другом филиале',
  BOOKINGS_REQUEST_NOT_CONFIRMABLE: 'Подтвердить можно только входящую заявку',
  BOOKINGS_CLIENT_NOT_FOUND: 'Клиент не найден',
  BOOKINGS_CLIENT_REF_INVALID: 'Выберите клиента из базы или заполните нового',
  BOOKINGS_CLIENT_PHONE_DUPLICATE: 'Клиент с таким телефоном уже есть — выберите его вместо создания нового',
  BOOKINGS_VEHICLE_NOT_FOUND: 'Машина не найдена',
  BOOKINGS_VEHICLE_WRONG_CLIENT: 'Эта машина принадлежит другому клиенту',
  BOOKINGS_VEHICLE_REF_INVALID: 'Выберите машину из гаража или заполните новую',
  BOOKINGS_END_BEFORE_START: 'Конец записи должен быть позже начала',
  BOOKINGS_NEEDS_SERVICES_OR_END: 'Выберите услуги — по ним считается длительность',
  BOOKINGS_SERVICE_NOT_FOUND: 'Услуга не найдена',
  BOOKINGS_REFS_NOT_FOUND: 'Клиент, машина или пост не найдены',
  BOOKINGS_MASTER_NOT_FOUND: 'Мастер не найден',
  BOOKINGS_SERVICE_NOT_ACTIVE: 'Услуга не найдена или убрана в архив',
  BOOKINGS_POST_INACTIVE: 'Пост отключён — выберите другой',
  BOOKINGS_OPEN_PRICE_SERVICE_NOT_SELECTED: same,
  BOOKINGS_PRICE_NOT_MANUAL: same,
  BOOKINGS_OPEN_PRICE_MUST_BE_POSITIVE: same,
  BOOKINGS_KIND_CHANGED_CONCURRENTLY: same,
  BOOKINGS_POST_KIND_MISMATCH: same,
  BOOKINGS_NO_FREE_POST: same,
  BOOKINGS_SLOT_CONFLICT: 'Это время уже занято другой записью',
  // The current API text dropped "vehicle" — see the doc comment above.
  BOOKINGS_CONFIRM_REQUIRES_ASSIGNMENT: 'Перед подтверждением укажите клиента, пост и время',
  // The API narrowed this check to just the client.
  BOOKINGS_CLIENT_REQUIRED: 'Укажите клиента, чтобы запланировать запись',
  BOOKINGS_VEHICLE_REF_CONFLICT: same,
  BOOKINGS_VEHICLE_LOCKED_BY_ORDER: same,
  BOOKINGS_STARTS_AT_REQUIRED: 'Укажите время',
  BOOKINGS_STALE_START: same,
  BOOKINGS_MANUAL_DURATION_NOT_ACKNOWLEDGED: same,
  BOOKINGS_STALE_END: same,
  BOOKINGS_MANUAL_FLAG_NEEDS_END: same,
  BOOKINGS_END_MANUAL_CONFLICT: same,
  BOOKINGS_CANNOT_STRETCH_NON_SLOT: same,
  BOOKINGS_INVALID_DATE: 'Неверная дата',
  BOOKINGS_ORG_NOT_FOUND: 'Студия не найдена',
  BOOKINGS_SLOT_TAKEN: 'Это время заняли, пока вы выбирали',
  BOOKINGS_OUTSIDE_HORIZON: same,
  BOOKINGS_TOO_MANY_REQUESTS: same,
  BOOKINGS_STUDIO_CLOSED: same,
  BOOKINGS_IMAGE_NOT_FOUND: 'Изображение не найдено',
  // `booking-rules.ts` — the generic (non-"order", non-"invoice") wording.
  BOOKINGS_ILLEGAL_STATUS_TRANSITION: 'Так статус менять нельзя',
  BOOKINGS_RESTORE_UNAVAILABLE: same,
  BOOKINGS_ONLINE_LIMIT: 'На этот номер уже есть две онлайн-записи. Позвоните в студию — поможем.',
  BOOKINGS_ONLINE_WHEN_REQUIRED: 'Выберите время записи.',
  BOOKINGS_ONLINE_DAY_CLOSED: 'В этот день студия не работает.',
  BOOKINGS_ONLINE_PART_CLOSED: 'В это время студия не работает.',
  BOOKINGS_ONLINE_PART_EXPIRED: 'Это время уже прошло. Выберите другое.',
  BOOKINGS_ONLINE_CLASS_UNAVAILABLE: 'Для этого класса машины услугу онлайн не записать — позвоните в студию.',
};

/**
 * The codes `apps/api/src/posts/post-error-codes.ts` sends — same shape as `BOOKING_CODE_MESSAGES`
 * above. All four are already Russian in the API (see the doc comment on `PostsService.update`), so
 * every entry but the 404 is `same`: the code routes them here, but there is nothing to rewrite.
 */
const POST_CODE_MESSAGES: Record<PostErrorCode, string | ((message: string) => string)> = {
  POSTS_NOT_FOUND: 'Пост не найден',
  POSTS_PINNED_BOOKINGS: same,
  POSTS_LAST_ACTIVE_POST: same,
  POSTS_POOL_BELOW_PEAK: same,
};

/**
 * The codes `apps/api/src/invoices/invoice-error-codes.ts` sends — same shape as `POST_CODE_MESSAGES`.
 * `INVOICES_PAYMENT_EXCEEDS_BALANCE` says «…по счёту», not the order's «…по заказу»: the API sends the
 * same English for both, and an invoice payment is checked against the invoice.
 */
const INVOICE_CODE_MESSAGES: Record<InvoiceErrorCode, string | ((message: string) => string)> = {
  INVOICES_NOT_FOUND: 'Счёт не найден',
  INVOICES_CLIENT_NOT_FOUND: 'Клиент не найден',
  INVOICES_CLIENT_NOT_COMPANY: 'Счета выставляются только юрлицам',
  INVOICES_NO_UNBILLED_ORDERS: 'За этот период нет выданных заказов без счёта',
  INVOICES_ORDER_NOT_FOUND: 'Заказ не найден',
  INVOICES_ONLY_DRAFT_REBUILDABLE: 'Пересобрать можно только черновик — отмените счёт и выставьте новый',
  INVOICES_CANNOT_CANCEL_STATUS: 'Такой счёт отменить нельзя',
  INVOICES_HAS_PAYMENTS: 'По счёту есть оплаты — сначала верните их',
  INVOICES_NOT_REVISABLE: same,
  INVOICES_REVISE_HAS_PAYMENTS: same,
  INVOICES_NUMBER_CONFLICT: same,
  INVOICES_ILLEGAL_STATUS_TRANSITION: 'Так статус счёта менять нельзя',
  INVOICES_CANCELLED: 'Счёт отменён',
  INVOICES_NOT_ISSUED: same,
  INVOICES_PAYMENT_EXCEEDS_BALANCE: 'Сумма больше остатка по счёту',
  INVOICES_BALANCE_DUE: 'По счёту остался долг. Сначала внесите оплату.',
  INVOICES_REQUISITES_INCOMPLETE: same,
};

/**
 * The codes `apps/api/src/materials/material-error-codes.ts` sends. `MATERIALS_STOCK_CHANGED_DURING_COUNT`
 * had no Russian before — it carries the name and both quantities, and the quantities are the whole
 * point of the sentence, so they are pulled out of the message.
 */
const MATERIAL_CODE_MESSAGES: Record<MaterialErrorCode, string | ((message: string) => string)> = {
  MATERIALS_NOT_FOUND: 'Материал не найден',
  MATERIALS_SUPPLIER_NOT_FOUND: 'Поставщик не найден',
  MATERIALS_LEGAL_ENTITY_NOT_FOUND: 'У поставщика нет такого юрлица',
  MATERIALS_LEGAL_ENTITY_NEEDS_SUPPLIER: 'Укажите поставщика',
  MATERIALS_BARCODE_INVALID: 'Штрих-код: от 4 до 64 символов — цифры, буквы и знаки . _ -',
  MATERIALS_PACK_SIZE_UNIT_TOGETHER: 'У фасовки должны быть и объём, и название единицы',
  MATERIALS_INTAKE_QTY_AND_PACKS: 'Заполните либо количество и цену, либо упаковки и цену упаковки — не оба сразу',
  MATERIALS_PACKS_AND_PRICE_TOGETHER: 'Укажите и число упаковок, и цену упаковки',
  MATERIALS_QTY_AND_PRICE_TOGETHER: 'Укажите и количество, и цену',
  MATERIALS_NO_PACK_SIZE: 'У материала не задана фасовка — задайте её или введите количество и цену',
  MATERIALS_INVALID_PACK_SIZE: 'У материала неверная фасовка — поправьте её перед приходом',
  MATERIALS_CORRECTION_MUST_BE_NEGATIVE: 'Исправление может только уменьшать количество',
  MATERIALS_CORRECTION_NOT_INTAKE: 'Исправлять можно только приход этого материала',
  MATERIALS_MOVE_NOT_FOUND: 'Приход не найден — обновите страницу',
  MATERIALS_CORRECTION_EXCEEDS_INTAKE: 'Исправление больше, чем пришло по накладной',
  MATERIALS_COUNTED_TWICE: 'Один и тот же материал посчитан дважды',
  MATERIALS_STOCK_CHANGED_DURING_COUNT: (message) => {
    const m = message.match(/^Stock for «([\s\S]+)» changed while you were counting \(([\s\S]+), not ([\s\S]+)\)\. Count it again\.$/);
    return m ? `Остаток «${m[1]}» изменился, пока вы считали: сейчас ${m[2]}, а вы ожидали ${m[3]}. Пересчитайте его` : message;
  },
  MATERIALS_PACK_CHANGED_DURING_COUNT: (message) => {
    // One code for a changed pack or a changed unit; the message says which.
    const m = message.match(/^The (pack|unit) of «([\s\S]+)» changed while you were counting/);
    return m
      ? `${m[1] === 'unit' ? 'Единицу' : 'Тару'} «${m[2]}» поменяли, пока вы считали — посчитайте её заново`
      : 'Тару или единицу поменяли, пока вы считали — посчитайте её заново';
  },
  MATERIALS_PACK_CHANGED: (message) => {
    const m = message.match(/^The (pack|unit) of «([\s\S]+)» changed while the sheet was open/);
    return m
      ? `${m[1] === 'unit' ? 'Единицу' : 'Тару'} «${m[2]}» поменяли, пока лист был открыт — откройте позицию заново`
      : 'Тару или единицу поменяли, пока лист был открыт — откройте позицию заново';
  },
  MATERIALS_ALREADY_ORDERED: 'Это уже заказали — второй раз не нужно',
  MATERIALS_NOT_NEEDED: 'Позиция на месте — заказывать нечего',
  MATERIALS_OPENING_PRICE_REQUIRED: (message) => {
    const m = message.match(/^«([\s\S]+)» is counted for the first time/);
    return m
      ? `«${m[1]}» считают впервые — укажите цену за упаковку (почём брали последний раз)`
      : 'Позицию считают впервые — укажите цену за упаковку (почём брали последний раз)';
  },
  MATERIALS_UNIT_LOCKED:
    'Единицу нельзя сменить: по позиции уже есть приход или пересчёт. Остаток записан в прежней единице',
  MATERIALS_OPENING_PRICE_TOO_SMALL: 'Цена за единицу меньше копейки — заведите единицу крупнее (л вместо мл)',
  MATERIALS_OPENING_PRICE_TWICE: 'Укажите одну цену — за упаковку или за единицу',
  MATERIALS_PRICE_REQUIRED: 'Укажите цену — без неё не посчитать, сколько денег ушло',
};

/**
 * The codes `apps/api/src/photos/photo-error-codes.ts` sends. `PHOTOS_TOO_LARGE` pulls the limit out of the English
 * message (the limit is the useful half).
 */
const PHOTO_CODE_MESSAGES: Record<PhotoErrorCode, string | ((message: string) => string)> = {
  PHOTOS_NOT_FOUND: 'Файл не найден',
  PHOTOS_NO_FILE_UPLOADED: 'Файл не выбран',
  PHOTOS_ACT_NOT_FOUND: 'Акт не найден',
  PHOTOS_DEFECT_NOT_FOUND: 'Дефект не найден',
  PHOTOS_ORDER_NOT_FOUND: 'Заказ не найден',
  PHOTOS_USER_NOT_FOUND: 'Сотрудник не найден',
  PHOTOS_MATERIAL_NOT_FOUND: 'Позиция склада не найдена',
  PHOTOS_ACT_FINALIZED: 'Акт финализирован — фото и видео к нему больше не добавить',
  PHOTOS_UNSUPPORTED_MEDIA: 'Это не изображение и не видео поддерживаемого формата',
  PHOTOS_UNSUPPORTED_IMAGE: 'Это не изображение поддерживаемого формата',
  PHOTOS_AVATAR_NOT_IMAGE: 'Аватар должен быть изображением',
  PHOTOS_NOT_AN_IMAGE: 'Нужна фотография, а не видео',
  PHOTOS_TOO_LARGE: (message) => {
    const m = message.match(/^(Image|Video) is larger than (\d+) MB$/);
    return m ? `${m[1] === 'Video' ? 'Видео' : 'Фотография'} больше ${m[2]} МБ` : message;
  },
};

/**
 * The codes `apps/api/src/payroll/payroll-error-codes.ts` sends. Four of them are already Russian in the
 * API (`same`). New wording: `PAYROLL_NOT_FOUND` — the bare 404 of marking a payout paid had none.
 */
const PAYROLL_CODE_MESSAGES: Record<PayrollErrorCode, string | ((message: string) => string)> = {
  PAYROLL_USER_NOT_FOUND: 'Сотрудник не найден',
  PAYROLL_ORDER_NOT_FOUND: 'Заказ не найден',
  PAYROLL_NOT_FOUND: 'Выплата не найдена',
  PAYROLL_PERIOD_END_BEFORE_START: 'Конец периода раньше начала',
  PAYROLL_PERIOD_IN_FUTURE: same,
  PAYROLL_PERIOD_OVERLAP: 'Период пересекается с уже закрытой выплатой этого мастера',
  PAYROLL_REVIEW_REQUIRED: 'Период не закрыт. Сначала разберите спорные работы.',
  PAYROLL_REVIEW_STALE: 'Данные заказа изменились. Проверьте обновлённый расчёт перед выбором.',
  PAYROLL_SHIFTS_COUNT_REQUIRED: 'Для мастера на посменной ставке укажите число смен',
  PAYROLL_SHIFT_DATE_INVALID: 'Укажите дату смены в формате ГГГГ-ММ-ДД',
  PAYROLL_SHIFTS_COUNT_INVALID: same,
  PAYROLL_ADMIN_SELECTION_CHANGED: 'Другой сотрудник уже изменил выбор. Проверьте, кто указан сейчас.',
  PAYROLL_WEEK_MONTHLY_SALARY: 'У сотрудника месячный оклад. Перейдите в «По месяцам», чтобы свести зарплату.',
  PAYROLL_ALREADY_CLOSED: 'Выплата за этот период уже закрыта',
  PAYROLL_MONTH_NOT_FINISHED: same,
  PAYROLL_ALREADY_PAID: 'Выплата уже проведена',
  PAYROLL_PERIOD_SETTLED: same,
  PAYROLL_MASTER_RATE_PAST: 'Выберите сегодняшнюю или будущую дату. Ставку задним числом менять нельзя.',
  PAYROLL_MASTER_RATE_DAY_STARTED: 'Сегодня уже выдавали машины. Новую ставку можно назначить с завтрашнего дня.',
  PAYROLL_SALARY_MUST_BE_EXPLICIT: same,
  PAYROLL_STUDIO_PCT_MUST_BE_EXPLICIT: same,
  PAYROLL_SETTINGS_HOURS_INVALID: 'Часы работы заданы неверно: нужен хотя бы один рабочий день, а открытие должно быть раньше закрытия.',
};

/** The codes `apps/api/src/absences/absence-error-codes.ts` sends. `same` = the API text is already Russian. */
const ABSENCE_CODE_MESSAGES: Record<AbsenceErrorCode, string | ((message: string) => string)> = {
  ABSENCES_USER_NOT_FOUND: 'Сотрудник не найден',
  ABSENCES_ENDS_BEFORE_START: 'Конец отсутствия раньше начала',
  ABSENCES_NOT_FOUND: 'Отсутствие не найдено',
};

/** The codes `apps/api/src/auth/auth-error-codes.ts` sends. `same` = the API text is already Russian. */
const AUTH_CODE_MESSAGES: Record<AuthErrorCode, string | ((message: string) => string)> = {
  AUTH_INVALID_CREDENTIALS: 'Неверный телефон или пароль',
  AUTH_INVALID_REFRESH_TOKEN: 'Сессия истекла — войдите заново',
  AUTH_TOKEN_MISSING: 'Сессия истекла — войдите заново',
  AUTH_TOKEN_INVALID: 'Сессия истекла — войдите заново',
  AUTH_ROLE_FORBIDDEN: 'Недостаточно прав для этого действия',
};

/** The codes `apps/api/src/branches/branch-error-codes.ts` sends. `same` = the API text is already Russian. */
const BRANCH_CODE_MESSAGES: Record<BranchErrorCode, string | ((message: string) => string)> = {
  BRANCHES_NOT_FOUND: 'Филиал не найден',
  BRANCHES_INACTIVE: 'Филиал отключён',
  BRANCHES_MULTI_BRANCH_DISABLED: 'Сначала включите режим нескольких филиалов',
  BRANCHES_DEFAULT_CANNOT_DEACTIVATE: 'Основной филиал отключить нельзя',
  BRANCHES_BRANCH_ID_REQUIRED: 'Укажите филиал',
  BRANCHES_FILTER_NEEDS_MULTI_BRANCH: 'Фильтр по филиалу доступен только в режиме нескольких филиалов',
  BRANCHES_EXTRA_BRANCHES_ACTIVE: 'Сначала отключите лишние филиалы',
};

/** The codes `apps/api/src/bundles/bundle-error-codes.ts` sends. `same` = the API text is already Russian. */
const BUNDLE_CODE_MESSAGES: Record<BundleErrorCode, string | ((message: string) => string)> = {
  BUNDLES_NOT_FOUND: 'Комплекс не найден',
  BUNDLES_SERVICE_NOT_FOUND: 'Услуга не найдена',
  BUNDLES_DUPLICATE_VEHICLE_CLASS: 'Для одного класса машины указано две цены',
  BUNDLES_DUPLICATE_SERVICE: 'Одна услуга указана в комплексе дважды',
  BUNDLES_OPEN_PRICE_SERVICE: same,
  BUNDLES_CHANGED_BY_SOMEONE_ELSE: 'Комплекс изменил кто-то ещё. Откройте его заново, чтобы не стереть чужую правку',
};

/** The codes `apps/api/src/clients/client-error-codes.ts` sends. `same` = the API text is already Russian. */
const CLIENT_CODE_MESSAGES: Record<ClientErrorCode, string | ((message: string) => string)> = {
  CLIENTS_NOT_FOUND: 'Клиент не найден',
};

/** The codes `apps/api/src/common/common-error-codes.ts` sends. `same` = the API text is already Russian. */
const COMMON_CODE_MESSAGES: Record<CommonErrorCode, string | ((message: string) => string)> = {
  COMMON_MONTH_BAD_FORMAT: same,
  COMMON_MONTH_OUT_OF_RANGE: same,
  COMMON_WEEK_NOT_MONDAY: 'Неделя начинается с понедельника — выберите понедельник.',
  COMMON_REF_ID_AND_CREATE: same,
  COMMON_IDEMPOTENCY_KEY_INVALID: 'Запрос пришёл с испорченным ключом повтора — обновите страницу и добавьте заново',
  COMMON_IDEMPOTENCY_KEY_RACE: 'Такой же запрос пришёл одновременно — нажмите ещё раз',
  COMMON_IDEMPOTENCY_KEY_REQUIRED: 'Запрос пришёл без ключа повтора — обновите страницу и повторите',
};

/** The codes `apps/api/src/reports/report-error-codes.ts` sends. `same` = the API text is already Russian. */
const REPORT_CODE_MESSAGES: Record<ReportErrorCode, string | ((message: string) => string)> = {
  REPORTS_USER_NOT_FOUND: 'Сотрудник не найден',
  REPORTS_TAX_PROFILE_NOT_CONFIGURED: 'Налоговый профиль студии не настроен',
  REPORTS_INVALID_RANGE: 'Неверный период',
  REPORTS_RANGE_END_BEFORE_START: 'Конец периода не может быть раньше начала',
};

/** The codes `apps/api/src/services/service-error-codes.ts` sends. `same` = the API text is already Russian. */
const SERVICE_CODE_MESSAGES: Record<ServiceErrorCode, string | ((message: string) => string)> = {
  SERVICES_NOT_FOUND: 'Услуга не найдена',
  SERVICES_WASH_TARIFF_UNAVAILABLE: 'Выберите действующую услугу с фиксированной ценой хотя бы для одного класса машин.',
  SERVICES_WRAP_SERVICE_ARCHIVED: 'Услуга в архиве. Выберите действующую услугу.',
  SERVICES_MATERIAL_NOT_FOUND: 'Материал не найден',
  SERVICES_DUPLICATE_VEHICLE_CLASS: 'Для одного класса машины указано две цены',
  SERVICES_DUPLICATE_MATERIAL: 'Один и тот же материал добавлен в норму дважды',
  SERVICES_STUDIO_CUT_OVER_100: 'Доля студии в процентах не может быть больше 100',
  SERVICES_CHANGED_BY_SOMEONE_ELSE: 'Услугу изменил кто-то ещё. Откройте её заново, чтобы не стереть чужую правку',
  SERVICES_PRICE_TYPE_HAS_OPEN_BOOKINGS: same,
  SERVICES_POST_KIND_HAS_FUTURE_BOOKINGS: same,
};

/** The codes `apps/api/src/smartgate/smartgate-error-codes.ts` sends. `same` = the API text is already Russian. */
const SMARTGATE_CODE_MESSAGES: Record<SmartgateErrorCode, string | ((message: string) => string)> = {
  SMARTGATE_BOOKING_NOT_FOUND: 'Запись не найдена',
  SMARTGATE_PLATE_MISSING: same,
  SMARTGATE_VISIT_TIME_MISSING: same,
  SMARTGATE_PASS_ALREADY_ISSUED: same,
  SMARTGATE_PASS_NOT_FOUND: same,
};

/** The codes `apps/api/src/suppliers/supplier-error-codes.ts` sends. `same` = the API text is already Russian. */
const SUPPLIER_CODE_MESSAGES: Record<SupplierErrorCode, string | ((message: string) => string)> = {
  SUPPLIERS_NOT_FOUND: 'Поставщик не найден',
  SUPPLIERS_LEGAL_ENTITY_NOT_FOUND: 'У поставщика нет такого юрлица',
};

/** The codes `apps/api/src/users/user-error-codes.ts` sends. `same` = the API text is already Russian. */
const USER_CODE_MESSAGES: Record<UserErrorCode, string | ((message: string) => string)> = {
  USERS_NOT_FOUND: 'Сотрудник не найден',
  USERS_SERVICE_NOT_FOUND: 'Услуга не найдена',
  USERS_CANNOT_DEACTIVATE_SELF: 'Себя отключить нельзя',
  USERS_LAST_OWNER: 'Нельзя отключить последнего владельца',
};

/** The codes `apps/api/src/vehicles/vehicle-error-codes.ts` sends. `same` = the API text is already Russian. */
const VEHICLE_CODE_MESSAGES: Record<VehicleErrorCode, string | ((message: string) => string)> = {
  VEHICLES_NOT_FOUND: 'Машина не найдена',
  VEHICLES_CLIENT_NOT_FOUND: 'Клиент не найден',
  VEHICLES_IN_SIGNED_ACT: same,
};

/** Prisma's unique-constraint message names the column; the admin knows the field by another name. */
const FIELD_LABELS: Record<string, string> = {
  phone: 'телефон',
  plate: 'госномер',
  plateNormalized: 'госномер',
  barcode: 'штрих-код',
  name: 'название',
};

/**
 * THE SECOND FAMILY OF ENGLISH, and I did not see it at all until I logged in and typed a short
 * password: «password must be longer than or equal to 6 characters», on the login screen, in production.
 *
 * These are not thrown by our code — `class-validator` composes them from the DTO decorators, so there
 * is no string to grep for and the first pass never found one. They arrive as an ARRAY (`message:
 * string[]`), which `lib/api.ts` already maps through `translate` one by one.
 *
 * They are formulaic, so they are translated by FORMULA rather than by phrase: one pattern per
 * decorator, and a field name that a human recognises. An unknown field degrades to its English name,
 * which is still better than the whole sentence being English.
 */
const FIELD_NAMES: Record<string, string> = {
  password: 'Пароль',
  phone: 'Телефон',
  name: 'Имя',
  role: 'Роль',
  price: 'Цена',
  amount: 'Сумма',
  qty: 'Количество',
  discountAmount: 'Скидка',
  durationMin: 'Длительность',
  vehicleClass: 'Класс машины',
  make: 'Марка',
  model: 'Модель',
  plate: 'Госномер',
  barcode: 'Штрих-код',
  startsAt: 'Время начала',
  endsAt: 'Время окончания',
  serviceIds: 'Услуги',
  materialId: 'Материал',
  serviceId: 'Услуга',
  clientId: 'Клиент',
  vehicleId: 'Машина',
  postId: 'Пост',
  masterId: 'Мастер',
  qtyNorm: 'Норма расхода',
  minQty: 'Минимальный остаток',
  unit: 'Единица измерения',
  packSize: 'Объём упаковки',
  packUnit: 'Название упаковки',
  workWarrantyMonths: 'Гарантия на работу',
  materialWarrantyMonths: 'Гарантия на материал',
  reason: 'Причина',
  comment: 'Комментарий',
  zone: 'Зона',
  section: 'Секция',
  kind: 'Тип',
};

const fieldName = (raw: string): string => FIELD_NAMES[raw] ?? raw;

/**
 * Prisma reports a COMPOSITE unique target as a column list — `orgId, phone`, because every unique
 * index in this schema is scoped by the tenant. Rendered naively that becomes «Такой orgId, phone уже
 * есть», which is not a sentence in any language. `orgId` is plumbing, never the thing the admin typed,
 * so it is dropped and whatever is left is what they collided on.
 */
function fieldLabel(target: string): string {
  const fields = target
    .split(',')
    .map((f) => f.trim())
    .filter((f) => f !== 'orgId' && f !== '');
  const labelled = fields.map((f) => FIELD_LABELS[f] ?? f);
  return labelled.length > 0 ? labelled.join(' и ') : 'значение';
}

/**
 * Codeless messages that carry a value, matched by formula. Same rule as `FALLBACK_EXACT`: only text our
 * services cannot attach a code to.
 */
const FALLBACK_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  // @nestjs/throttler on the login route (`throttle/login-throttle.ts` loginThrottleMessage, via the
  // module's errorMessage) — no code. The minutes are the useful half: «попробуйте позже» would leave the
  // admin at the counter pressing the button every ten seconds and wondering if it is broken.
  [
    /^Too many login attempts\. Try again in (\d+) min$/,
    (m) => {
      const n = Number(m[1]);
      return `Слишком много попыток входа. Попробуйте снова через ${n} ${plural(n, 'минуту', 'минуты', 'минут')}`;
    },
  ],
  // Global `PrismaExceptionFilter` (`prisma/prisma-exception.filter.ts`) turns a P2002 into this — no code.
  [/^Duplicate value for (.+)$/, (m) => `Такой ${fieldLabel(m[1])} уже есть`],

  // --- class-validator: one pattern per decorator, not one per message ------------------------------
  // Found by LOGGING IN, not by grepping: «password must be longer than or equal to 6 characters» was
  // on the production login screen while I was congratulating myself on 107/107. There is no string to
  // grep for — these are composed from the DTO at request time — so a search of our own source could
  // never have found them. The formula IS the message, so the formula is what gets translated.
  [
    /^(\w+) must be longer than or equal to (\d+) characters$/,
    (m) => `${fieldName(m[1])} — не короче ${m[2]} ${plurChars(Number(m[2]))}`,
  ],
  [
    /^(\w+) must be shorter than or equal to (\d+) characters$/,
    (m) => `${fieldName(m[1])} — не длиннее ${m[2]} ${plurChars(Number(m[2]))}`,
  ],
  [/^(\w+) must not be less than (-?[\d.]+)$/, (m) => `${fieldName(m[1])} — не меньше ${m[2]}`],
  [/^(\w+) must not be greater than (-?[\d.]+)$/, (m) => `${fieldName(m[1])} — не больше ${m[2]}`],
  [/^(\w+) should not be empty$/, (m) => `${fieldName(m[1])} — обязательное поле`],
  [/^(\w+) must be a positive number$/, (m) => `${fieldName(m[1])} — должно быть больше нуля`],
  [/^(\w+) must be a valid ISO 8601 date string$/, (m) => `${fieldName(m[1])} — неверная дата`],
  [/^(\w+) must be one of the following values: (.+)$/, (m) => `${fieldName(m[1])} — недопустимое значение`],
  [
    /^(\w+) must be a number conforming to the specified constraints$/,
    (m) => `${fieldName(m[1])} — должно быть числом`,
  ],
  [/^(\w+) must be an integer number$/, (m) => `${fieldName(m[1])} — должно быть целым числом`],
  [/^(\w+) must be a boolean value$/, (m) => `${fieldName(m[1])} — неверное значение`],
  [/^(\w+) must be a string$/, (m) => `${fieldName(m[1])} — неверное значение`],
  [/^(\w+) must be an array$/, (m) => `${fieldName(m[1])} — неверное значение`],
  [/^(\w+) should not be null or undefined$/, (m) => `${fieldName(m[1])} — обязательное поле`],
  [/^(\w+) must contain at least 1 elements$/, (m) => `${fieldName(m[1])} — выберите хотя бы один`],
];

/**
 * «не короче 6 символов», «не короче 21 символа». The genitive after «короче» takes the plural for
 * everything except a bare one — so this is not the usual three-way Russian plural, it is a two-way one,
 * and getting it wrong reads as a machine talking.
 */
const plurChars = (n: number): string => (n % 10 === 1 && n % 100 !== 11 ? 'символа' : 'символов');

/**
 * `code`, when the API sent one, is tried FIRST — every module's own throws carry one, and it is right
 * regardless of the exact English on the other end of it. No code (framework/library text), or a code no
 * dictionary knows, falls back to the by-text lookup below; anything still unmatched is shown as it came.
 */
export function translate(message: string, code?: string): string {
  if (code && isActErrorCode(code)) {
    const byCode = ACT_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isOrderErrorCode(code)) {
    const byCode = ORDER_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isBookingErrorCode(code)) {
    const byCode = BOOKING_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isPostErrorCode(code)) {
    const byCode = POST_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isInvoiceErrorCode(code)) {
    const byCode = INVOICE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isMaterialErrorCode(code)) {
    const byCode = MATERIAL_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isPhotoErrorCode(code)) {
    const byCode = PHOTO_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isPayrollErrorCode(code)) {
    const byCode = PAYROLL_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isAbsenceErrorCode(code)) {
    const byCode = ABSENCE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isAuthErrorCode(code)) {
    const byCode = AUTH_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isBranchErrorCode(code)) {
    const byCode = BRANCH_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isBundleErrorCode(code)) {
    const byCode = BUNDLE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isClientErrorCode(code)) {
    const byCode = CLIENT_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isCommonErrorCode(code)) {
    const byCode = COMMON_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isReportErrorCode(code)) {
    const byCode = REPORT_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isServiceErrorCode(code)) {
    const byCode = SERVICE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isSmartgateErrorCode(code)) {
    const byCode = SMARTGATE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isSupplierErrorCode(code)) {
    const byCode = SUPPLIER_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isUserErrorCode(code)) {
    const byCode = USER_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }
  if (code && isVehicleErrorCode(code)) {
    const byCode = VEHICLE_CODE_MESSAGES[code];
    return typeof byCode === 'function' ? byCode(message) : byCode;
  }

  const exact = Object.hasOwn(FALLBACK_EXACT, message) ? FALLBACK_EXACT[message] : undefined;
  if (exact) return exact;

  for (const [re, build] of FALLBACK_PATTERNS) {
    const match = message.match(re);
    if (match) return build(match);
  }

  // Unknown message: show it as it came. An English sentence an admin can quote to us beats
  // «Произошла ошибка», which tells nobody anything — and it degrades instead of breaking.
  return message;
}
