import { Prisma } from '@prisma/client';
import { zonedDateString } from './zoned-year';

type Decimal = Prisma.Decimal;
const D = (n: string | number): Decimal => new Prisma.Decimal(n);

/**
 * The patent runway. One question: in which year does the tenant stop being on ПСН, and when does he
 * find out? Not "what tax do I owe" — this screen does not compute tax and does not replace an
 * accountant.
 *
 * Everything here is a pure function of (cash income series, the law). Verified 2026-07-09 against
 * the text of the Tax Code; see the two tables below. They are DIFFERENT schedules and an earlier
 * revision of our architecture doc conflated them.
 */

/**
 * Right to apply ПСН — п. 6 ст. 346.45 НК РФ, as amended by 425-ФЗ of 28.11.2025.
 * Indexed by the year the patent is FOR.
 */
export function psnLimitForYear(year: number): Decimal {
  if (year <= 2025) return D(60_000_000);
  if (year === 2026) return D(20_000_000);
  if (year === 2027) return D(15_000_000);
  return D(10_000_000); // 2028 and onwards
}

/**
 * Automatic exemption from VAT on УСН — ст. 145 НК РФ, current wording: "20 миллионов рублей за
 * 2025 - 2028 годы, 15 миллионов рублей за 2029 год, 10 миллионов рублей за 2030 год и последующие".
 *
 * Indexed by the year the INCOME was earned; it governs the following year. This schedule was frozen
 * by a later law and does NOT follow the ПСН one. Do not reuse `psnLimitForYear` here — that mistake
 * has already been made once, and it told the client he would owe VAT when he will not.
 */
export function vatThresholdForIncomeYear(incomeYear: number): Decimal {
  if (incomeYear <= 2024) return D(60_000_000);
  if (incomeYear <= 2028) return D(20_000_000);
  if (incomeYear === 2029) return D(15_000_000);
  return D(10_000_000); // 2030 and onwards
}

/** Straight-line extrapolation of the year's close from what has come in so far. */
export function projectClose(incomeToDate: Decimal, elapsedMs: number, totalMs: number): Decimal {
  // The first instant of the year: nothing has elapsed, so the only honest projection is what we have.
  if (elapsedMs <= 0) return incomeToDate;
  if (elapsedMs >= totalMs) return incomeToDate;
  return incomeToDate.mul(totalMs).div(elapsedMs).toDecimalPlaces(2);
}

export type NextYearVerdict = 'ELIGIBLE' | 'AT_RISK' | 'INELIGIBLE';

/**
 * Cash income only ever grows, so once what has ALREADY arrived exceeds next year's limit, the answer
 * is settled — it is a fact, not a forecast. That asymmetry is the whole reason to separate the two.
 */
export function nextYearVerdict(incomeToDate: Decimal, projectedClose: Decimal, nextYearLimit: Decimal): NextYearVerdict {
  if (incomeToDate.gt(nextYearLimit)) return 'INELIGIBLE';
  if (projectedClose.gt(nextYearLimit)) return 'AT_RISK';
  return 'ELIGIBLE';
}

export interface RunwayInput {
  currentYear: number;
  /** Cash income of closed years. Missing years count as zero. */
  incomeByYear: ReadonlyMap<number, Decimal>;
  /** Projected close of `currentYear`. */
  projectedClose: Decimal;
  growthPct: number;
  horizonYears?: number;
}

export interface Runway {
  lastPatentYear: number | null;
  firstYearWithoutPatent: number | null;
  /** The day the answer stops being a forecast: 31 December of the year whose income decides it. */
  knownOn: string | null;
  /**
   * How far we looked. `firstYearWithoutPatent: null` means "not by this year" — never "never".
   * A six-year window used to hide a failure in the seventh and report it as safety.
   */
  searchedThroughYear: number;
  projection: Array<{ year: number; income: string; limitOfNextYear: string; grantsNextYear: boolean }>;
}

/**
 * Far enough that a positive growth rate always runs out inside it: the limit stops falling at 10 млн
 * in 2028, so any growth at all eventually crosses it. Only a flat-or-shrinking tenant already under
 * the limit survives the whole window, and for him `null` is the true answer, not a truncated one.
 */
const DEFAULT_HORIZON_YEARS = 30;

/**
 * 425-ФЗ added the rule that decides everything here: to hold a patent for year Y, income of year
 * Y−1 must not exceed the limit OF YEAR Y. So the answer for 2028 is fixed by the number that closes
 * on 31 December 2027 — a year before it bites.
 *
 * (The other failure mode, blowing the limit mid-year and losing the patent retroactively, is
 * `retroactiveBreach`. They are different events with opposite consequences.)
 */
export function patentRunway(input: RunwayInput): Runway {
  const { currentYear, incomeByYear, projectedClose, growthPct } = input;
  const horizon = input.horizonYears ?? DEFAULT_HORIZON_YEARS;
  const searchedThroughYear = currentYear + horizon;
  // -100% wipes income out; Decimal.pow(0, 0) is 1, which would resurrect the current year's income
  // in every future year. Clamp the factor at zero and let it stay there.
  const growth = Prisma.Decimal.max(D(100).plus(growthPct).div(100), D(0));

  const incomeOf = (year: number): Decimal => {
    if (year < currentYear) return incomeByYear.get(year) ?? D(0);
    if (year === currentYear) return projectedClose;
    return projectedClose.mul(growth.pow(year - currentYear)).toDecimalPlaces(2);
  };

  const projection: Runway['projection'] = [];

  // Start at the current year: if last year's actual income already exceeded this year's limit, the
  // patent he is holding right now should never have been issued.
  for (let year = currentYear; year <= searchedThroughYear; year++) {
    const priorIncome = incomeOf(year - 1);
    const limit = psnLimitForYear(year);
    const grants = priorIncome.lte(limit); // "не превышает" — exactly at the limit still passes

    projection.push({
      year: year - 1,
      income: priorIncome.toFixed(2),
      limitOfNextYear: limit.toFixed(2),
      grantsNextYear: grants,
    });

    // Stop at the first refusal. Everything after it is a projection of a world that does not happen:
    // he is not on the patent any more, so later years have no patent to lose.
    if (!grants) {
      return {
        lastPatentYear: year - 1,
        firstYearWithoutPatent: year,
        knownOn: `${year - 1}-12-31`,
        searchedThroughYear,
        projection,
      };
    }
  }

  return { lastPatentYear: null, firstYearWithoutPatent: null, knownOn: null, searchedThroughYear, projection };
}

export interface BreachInput {
  incomeToDate: Decimal;
  projectedClose: Decimal;
  /** `psnLimitForYear(currentYear)`. */
  limit: Decimal;
  yearStart: Date;
  yearEnd: Date;
  now: Date;
  /** Start of the patent's tax period. The loss dates back to THIS, not to 1 January. */
  patentStart: Date;
  /** Dates are rendered as the tenant writes them. The Moscow year starts on 31 December in UTC. */
  timeZone: string;
}

export interface Breach {
  /** The limit is already gone. The recomputation is owed; it is not a risk any more. */
  breached: boolean;
  willBreach: boolean;
  /** Straight-line estimate. Null once `breached` — then the date is history, not a projection. */
  projectedBreachDate: string | null;
  /** Income of the patent's tax period, which gets recomputed under УСН from `patentStart`. */
  incomeAtRisk: string;
  lossEffectiveFrom: string;
}

/**
 * Exceeding the limit DURING the year revokes the patent from the start of the period it was issued
 * for — 1 April, if the patent runs from 1 April. Not from the day of the breach, and not from
 * 1 January. By the time anyone notices, the damage has already accrued. This screen exists for this.
 */
export function retroactiveBreach(input: BreachInput): Breach {
  const { incomeToDate, projectedClose, limit, yearStart, yearEnd, now, patentStart, timeZone } = input;

  const breached = incomeToDate.gt(limit);
  const willBreach = breached || projectedClose.gt(limit);

  let projectedBreachDate: string | null = null;
  if (!breached && willBreach) {
    const elapsedMs = now.getTime() - yearStart.getTime();
    // `willBreach` implies a positive run rate: projectedClose > limit >= 0 means income has arrived.
    const remaining = limit.minus(incomeToDate);
    const msToBreach = remaining.mul(elapsedMs).div(incomeToDate).toNumber();
    const at = Math.min(now.getTime() + msToBreach, yearEnd.getTime() - 1);
    projectedBreachDate = zonedDateString(new Date(at), timeZone);
  }

  // The share of the year the patent covers, applied to the year's projected income. Straight-line,
  // like everything else here; a patent that runs the whole calendar year (the common case) puts the
  // whole year at risk and the scaling is a no-op.
  const yearMs = yearEnd.getTime() - yearStart.getTime();
  const patentMs = Math.max(0, yearEnd.getTime() - Math.max(patentStart.getTime(), yearStart.getTime()));
  const incomeAtRisk = willBreach ? projectedClose.mul(patentMs).div(yearMs).toDecimalPlaces(2) : D(0);

  return {
    breached,
    willBreach,
    projectedBreachDate,
    incomeAtRisk: incomeAtRisk.toFixed(2),
    lossEffectiveFrom: zonedDateString(patentStart, timeZone),
  };
}
