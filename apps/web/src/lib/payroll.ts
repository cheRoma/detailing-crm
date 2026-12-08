import 'server-only';
import { redirect } from 'next/navigation';
import { ApiError, apiGet } from './api';

/**
 * Деньги одного человека за месяц.
 *
 * Всё, что здесь названо деньгами, приходит ОДНИМ ответом с одного маршрута. Второго места, где
 * складываются суммы, в вебе нет и быть не должно: экран, собранный из двух источников, однажды
 * разойдётся сам с собой, и человек, который складывает то, что видит, перестанет верить обоим
 * числам. Поэтому даже `earned` считает API, а не витрина.
 */

/** Одна работа, за которую начислено: заказ, машина, услуга, день выдачи и день самой работы. */
export interface PayrollLine {
  orderId: string;
  canOpenOrder: boolean;
  /** По нему строка попадает в неделю/месяц: деньги начисляются, когда машину отдали. */
  deliveredAt: string;
  /** Когда работу делали (запись строки или визит заказа). Только подпись — в расчёт не входит. */
  workedAt: string;
  serviceName: string;
  plate: string | null;
  vehicle: string;
  amount: string;
}

export type AdjustmentType = 'BONUS' | 'ADVANCE' | 'PENALTY' | 'OUTSOURCE';

export interface PayrollAdjustment {
  id: string;
  type: AdjustmentType;
  amount: string;
  note: string | null;
  orderId: string | null;
  createdAt: string;
  /** Вошла ли строка в итоги. false ⇒ уже закрыта сводом и живёт там, а не здесь. */
  counted: boolean;
}

export interface SettledPayout {
  id: string;
  /** OPEN — начислено и ждёт выдачи; PAID — выдано. Третьего состояния нет. */
  status: 'OPEN' | 'PAID';
  periodStart: string;
  periodEnd: string;
  accrued: string;
  paid: string;
  paidAt: string | null;
}

export type SalaryUnit = 'PER_PERIOD' | 'PER_SHIFT';

export interface PayrollOrderChecks {
  paidPairs: Array<{
    first: { id: string; day: string; paid: string };
    second: { id: string; day: string; paid: string };
  }>;
  fullDiscounts: Array<{ id: string; day: string; discount: string; pay: string }>;
}

/** Monthly salary and studio-profit terms; personal master percentages have their own daily history. */
export interface PayTermsVersion {
  /** Месяц, С КОТОРОГО действуют, `ГГГГ-ММ`. */
  month: string;
  salary: string | null;
  salaryUnit: SalaryUnit | null;
  /** % от «осталось студии» в этой версии; null — не было. */
  studioProfitPct: string | null;
}

export interface PayrollProfile {
  userId: string;
  /** null ⇒ оклада нет, человек получает только долю с работ. */
  salary: string | null;
  /** null, когда оклада нет: единицы без оклада не существует. */
  salaryUnit: SalaryUnit | null;
  /** Месяц, с которого действуют показанные условия. null — условий не заводили. */
  effectiveFrom: string | null;
  /** % от «осталось студии» (администратору), «5.00». null — не получает. */
  studioProfitPct: string | null;
  /** Лента версий, новые сверху. Изменение условий должно быть ВИДНО, а не только подействовать. */
  history: PayTermsVersion[];
}

export interface MasterRate {
  effectiveFrom: string;
  percent: string | null;
}

export const getMasterRates = (userId: string) =>
  apiGet<{ rates: MasterRate[] }>(`/payroll/config/${encodeURIComponent(userId)}/master-rates`);

/** Условия оплаты, действовавшие В УКАЗАННОМ МЕСЯЦЕ. OWNER-only на API. */
export const getPayrollProfile = (userId: string, month?: string) => {
  const q = month ? `?month=${encodeURIComponent(month)}` : '';
  return apiGet<PayrollProfile>(`/payroll/profiles/${encodeURIComponent(userId)}${q}`);
};

export const SALARY_UNIT_LABELS: Record<SalaryUnit, string> = {
  PER_PERIOD: 'в месяц',
  PER_SHIFT: 'за смену',
};

export interface PayrollMonth {
  userId: string;
  name: string;
  /** Месяц `ГГГГ-ММ` — у месячного разбора; у недельного вместо него `week`. */
  month?: string;
  /** Понедельник недели `ГГГГ-ММ-ДД` — у недельного разбора. */
  week?: string;
  /** Only the owner's weekly report includes checks across orders and customer payments. */
  orderChecks?: PayrollOrderChecks;
  /** Actual daily shifts are counted by the API, including a week with zero shifts. */
  trackedShifts?: boolean;
  manualShiftsBefore?: string | null;
  manualShifts?: number | null;
  adminWork?: {
    shiftDays: string[];
    legacyBase: string;
    legacyAmount: string;
    orders: Array<{
      id: string; day: string; base: string; amount: string;
      total: string; materialsCost: string; pay: string; film: string; other: string;
    }>;
  };
  /** % от «осталось студии» за период (администратору); 0.00 — процента нет. Входит в `earned`. */
  studioShare: string;
  studioProfitPct: string | null;
  /** База процента — «осталось студии» за период; null, если процента нет. */
  studioLeft: string | null;
  /** Неделя сотрудника с окладом в месяц: итогов нет (прочерки), смотреть месяц. */
  monthlySalary?: boolean;
  orderCount: number;
  worksTotal: string;
  commission: string;
  salary: string;
  salaryUnit: SalaryUnit | null;
  bonus: string;
  advance: string;
  penalty: string;
  outsource: string;
  /**
   * Начислено до вычетов: commission + salary + bonus + outsource. Считает API, не витрина.
   * null при `basis: 'split'` — месячного итога у месяца, сведённого отрезками, не существует.
   */
  earned: string | null;
  /** Пересчёт на сейчас: earned − advance − penalty. null при `split`, как и `earned`. */
  net: string | null;
  /**
   * То, что выплачивается, — единственное число, которому можно подписать «К выплате».
   * У сведённого месяца это сумма сводов, у несведённого — `net`. Разница не косметическая:
   * после сведения корректировки уходят из расчёта, а комиссия считается заново, поэтому `net`
   * закрытого месяца отвечает на другой вопрос и бывает больше выплаченного.
   */
  payable: string | null;
  /**
   * 'none' — не сведён · 'full' — свод покрывает весь месяц · 'partial' — закрыт кусками
   * (недельный свод, свод на стыке месяцев). У частичного честного единого «к выплате» нет.
   */
  coverage: 'none' | 'full' | 'partial';
  /**
   * Откуда взяты числа: 'live' — пересчёт (сводов нет) · 'payout' — один свод, равный месяцу, и
   * показано то, что видел он · 'split' — своды есть, но месячной картины из них не собрать, поэтому
   * показан НЕСВЕДЁННЫЙ остаток, а суммы — в самих сводах.
   */
  basis: 'live' | 'payout' | 'split';
  /** Месяц сведён ЦЕЛИКОМ. Не то же, что «есть пересекающийся свод». */
  settled: boolean;
  /** Пересчёт разошёлся со сводом ⇒ после сведения в месяц добавилась работа. Надо увидеть. */
  accrualDiffersFromPayout: boolean;
  /** Число смен, по которому посчитан оклад «за смену». null ⇒ не задано, оклад за смены = 0. */
  shiftsCount: number | null;
  paidUntil: string | null;
  lines: PayrollLine[];
  adjustments: PayrollAdjustment[];
  settledPayouts: SettledPayout[];
}

/**
 * Разбор по одному сотруднику. OWNER-only на API — администратору сюда нельзя.
 *
 * `shifts` — число смен для оплаты «за смену». Уходит В РАСЧЁТ, чтобы витрина показала тот же
 * оклад, который начислит сведение месяца: без него превью считало бы ноль, а сведение — полную
 * ставку × смены.
 */
async function ownerPayroll(userId: string, period: 'month' | 'week', value: string, shifts?: number) {
  const id = encodeURIComponent(userId);
  const q = new URLSearchParams({ [period]: value });
  if (shifts != null) q.set('shifts', String(shifts));
  try {
    return await apiGet<PayrollMonth>(`/reports/payroll/${id}${period === 'week' ? '/week' : ''}?${q}`);
  } catch (e) {
    if (shifts != null && e instanceof ApiError && e.code === 'PAYROLL_SHIFTS_COUNT_INVALID') {
      // A bookmarked total may exceed the number of manual days left in the transition month.
      q.delete('shifts');
      q.set('error', e.message);
      redirect(`/staff/${id}?${q}`);
    }
    throw e;
  }
}

export const getPayrollForUser = (userId: string, month: string, shifts?: number) =>
  ownerPayroll(userId, 'month', month, shifts);

/** Неделя сотрудника, пн–вс. `week` — дата понедельника. `shifts` — смены за эту неделю. */
export const getPayrollForWeek = (userId: string, week: string, shifts?: number) =>
  ownerPayroll(userId, 'week', week, shifts);

/** Свой месяц. `userId` API берёт из токена — передать чужой некуда. */
export const getMyPayroll = (month: string) =>
  apiGet<PayrollMonth>(`/me/payroll?month=${encodeURIComponent(month)}`);

/** Своя неделя пн–вс. */
export const getMyPayrollWeek = (week: string) =>
  apiGet<PayrollMonth>(`/me/payroll/week?week=${encodeURIComponent(week)}`);

export const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = {
  ADVANCE: 'Аванс',
  BONUS: 'Премия',
  PENALTY: 'Штраф',
  OUTSOURCE: 'Подряд',
};

/** Знак в сводке: аванс и штраф вычитаются, премия и подряд начисляются. */
export const ADJUSTMENT_SIGN: Record<AdjustmentType, -1 | 1> = {
  ADVANCE: -1,
  BONUS: 1,
  PENALTY: -1,
  OUTSOURCE: 1,
};

/**
 * Текущий месяц ПО UTC — тем же календарём, каким API режет зарплатное окно.
 *
 * Не по Москве, хотя студия живёт по ней. Аванс записывается временем сервера и попадает в UTC-месяц;
 * если бы страница считала «сейчас» по Москве, то 31 июля после 21:00 UTC она открывала бы август,
 * показывала форму аванса — а запись легла бы в июль, возможно уже сведённый. Расхождение окна
 * витрины с окном денег и есть та ошибка, ради которой `monthBounds` привели к UTC.
 */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTH_NAMES = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

/** «2026-07» → «июль 2026». Читает владелец, а не машина. */
export function formatMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  return `${MONTH_NAMES[Number(m[2]) - 1] ?? month} ${m[1]}`;
}

const MONTH_NAMES_OF = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

/**
 * «2026-07» → «июля 2026», для оборота «с …».
 *
 * Отдельная форма, а не склейка: «с июль 2026» — то, как говорит программа, а не человек, и на
 * экране, который читает владелец, это заметно сразу.
 */
export function formatMonthGenitive(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  return `${MONTH_NAMES_OF[Number(m[2]) - 1] ?? month} ${m[1]}`;
}

/** Соседний месяц, для переключателя. `delta` в месяцах, знак любой. */
export function shiftMonth(month: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Потолок числа смен — ТОТ ЖЕ, что в `MonthQueryDto` на API.
 *
 * Стоит рядом с чтением параметра, потому что расхождение здесь ломает страницу целиком: значение,
 * которое веб пропустил, а API отверг, прилетает четырёхсоткой внутрь `Promise.all`, а `catch` на
 * странице ловит только 404 — владелец видит экран ошибки вместо карточки сотрудника.
 */
export const MAX_SHIFTS = 366;

/** Число смен из адресной строки. Мусор и перебор — молча в undefined: это подсказка, а не ввод. */
export function parseShifts(raw: string | undefined): number | undefined {
  if (!/^\d{1,3}$/.test(raw ?? '')) return undefined;
  const n = Number(raw);
  return n >= 0 && n <= MAX_SHIFTS ? n : undefined;
}

/** Валиден ли месяц как параметр. Мусор не показываем — API его всё равно отвергнет. */
export const isMonth = (v: string | undefined): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

// Недели живут в чистом модуле: их читают и e2e-спеки, а этот файл — `server-only`.
export * from './weeks';
