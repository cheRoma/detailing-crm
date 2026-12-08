import { Prisma } from '@prisma/client';
import {
  nextYearVerdict,
  patentRunway,
  projectClose,
  psnLimitForYear,
  retroactiveBreach,
  vatThresholdForIncomeYear,
} from './tax-math';

const D = (n: string | number) => new Prisma.Decimal(n);
const M = (millions: number) => D(millions * 1_000_000);

describe('the two schedules are not the same schedule', () => {
  // An earlier revision of our architecture doc copied the ПСН schedule onto VAT and told the client
  // he would owe VAT the moment he lost the patent. He will not. This test is that mistake's headstone.
  it('drops the patent limit but freezes the VAT threshold', () => {
    expect(psnLimitForYear(2026)).toEqual(M(20));
    expect(psnLimitForYear(2027)).toEqual(M(15));
    expect(psnLimitForYear(2028)).toEqual(M(10));

    expect(vatThresholdForIncomeYear(2025)).toEqual(M(20));
    expect(vatThresholdForIncomeYear(2026)).toEqual(M(20));
    expect(vatThresholdForIncomeYear(2027)).toEqual(M(20));
    expect(vatThresholdForIncomeYear(2028)).toEqual(M(20));
  });

  it('diverges exactly where the doc said they agreed', () => {
    expect(psnLimitForYear(2027)).not.toEqual(vatThresholdForIncomeYear(2027));
    expect(psnLimitForYear(2028)).not.toEqual(vatThresholdForIncomeYear(2028));
  });

  it('lowers the VAT threshold only from 2029', () => {
    expect(vatThresholdForIncomeYear(2029)).toEqual(M(15));
    expect(vatThresholdForIncomeYear(2030)).toEqual(M(10));
    expect(vatThresholdForIncomeYear(2031)).toEqual(M(10));
  });

  it('keeps the pre-reform patent limit for years before 2026', () => {
    expect(psnLimitForYear(2025)).toEqual(M(60));
    expect(vatThresholdForIncomeYear(2024)).toEqual(M(60));
  });
});

describe('projectClose', () => {
  const year = 365 * 24 * 3600_000;

  it('extrapolates straight-line', () => {
    expect(projectClose(D('1000000'), year / 4, year)).toEqual(D('4000000'));
  });

  it('does not divide by zero on the first instant of the year', () => {
    expect(projectClose(D('0'), 0, year)).toEqual(D('0'));
  });

  it('never projects below what has already arrived', () => {
    expect(projectClose(D('9999999.99'), year, year)).toEqual(D('9999999.99'));
  });

  it('stays decimal — no float drift', () => {
    const out = projectClose(D('0.10'), year / 3, year);
    expect(out.toFixed(2)).toBe('0.30');
  });
});

describe('nextYearVerdict', () => {
  const limit = M(15);

  it('calls it INELIGIBLE once the money that already arrived exceeds the limit', () => {
    // Cash income cannot go down. This is a fact, not a forecast, and the wording must say so.
    expect(nextYearVerdict(M(16), M(20), limit)).toBe('INELIGIBLE');
  });

  it('calls it AT_RISK when only the projection exceeds the limit', () => {
    expect(nextYearVerdict(M(8), M(17), limit)).toBe('AT_RISK');
  });

  it('calls it ELIGIBLE when the projection stays under', () => {
    expect(nextYearVerdict(M(8), M(14), limit)).toBe('ELIGIBLE');
  });

  it('treats exactly-at-the-limit as passing, because the law says "не превышает"', () => {
    expect(nextYearVerdict(M(15), M(15), limit)).toBe('ELIGIBLE');
  });
});

describe('patentRunway — the prior-year test', () => {
  const closed = new Map([[2025, M(10)]]); // Иван: «оборот грязных денег в прошлом году 10 млн»

  it('loses the patent in 2028, and he learns it on 31 December 2027', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(12), growthPct: 20 });

    expect(runway.firstYearWithoutPatent).toBe(2028);
    expect(runway.lastPatentYear).toBe(2027);
    expect(runway.knownOn).toBe('2027-12-31');
  });

  it('squeaks through forever at zero growth — 10 млн is exactly the 2028 limit', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(10), growthPct: 0 });
    expect(runway.firstYearWithoutPatent).toBeNull();
    expect(runway.knownOn).toBeNull();
  });

  it('any growth at all kills the 2028 patent', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(10.5), growthPct: 1 });
    expect(runway.firstYearWithoutPatent).toBe(2028);
  });

  /** The patent he is holding right now should never have been issued. */
  it('flags the current year when last year already broke this year\'s limit', () => {
    const runway = patentRunway({
      currentYear: 2026,
      incomeByYear: new Map([[2025, M(25)]]),
      projectedClose: M(25),
      growthPct: 0,
    });
    expect(runway.firstYearWithoutPatent).toBe(2026);
    expect(runway.knownOn).toBe('2025-12-31');
  });

  it('is decided by the PRIOR year, not the year itself', () => {
    // Income of 2027 = 14.4M, under 2027's own limit of 15M — but it is 2028's limit of 10M that
    // 2027's number is measured against. Comparing a year to its own limit gives the wrong date.
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(12), growthPct: 20 });
    const y2027 = runway.projection.find((p) => p.year === 2027)!;
    expect(y2027.income).toBe('14400000.00');
    expect(y2027.limitOfNextYear).toBe('10000000.00');
    expect(y2027.grantsNextYear).toBe(false);
  });

  it('treats a missing closed year as zero rather than throwing', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: new Map(), projectedClose: M(1), growthPct: 0 });
    expect(runway.firstYearWithoutPatent).toBeNull();
  });

  /**
   * Found by Codex. A six-year window reported a failure in the seventh year as `null`, which reads
   * as "you are safe" — the one answer this function must never give wrongly. 6M growing at 10%
   * crosses 10M during 2032, so the 2033 patent is refused.
   */
  it('does not report safety just because the failure is past the window', () => {
    const runway = patentRunway({
      currentYear: 2026,
      incomeByYear: new Map([[2025, M(5)]]),
      projectedClose: M(6),
      growthPct: 10,
    });
    expect(runway.firstYearWithoutPatent).toBe(2033);
    expect(runway.knownOn).toBe('2032-12-31');
  });

  it('says how far it looked, so null means "not by then" and not "never"', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(10), growthPct: 0 });
    expect(runway.firstYearWithoutPatent).toBeNull();
    expect(runway.searchedThroughYear).toBe(2056);
  });

  it('stops projecting after the patent is gone — later years have none to lose', () => {
    const runway = patentRunway({ currentYear: 2026, incomeByYear: closed, projectedClose: M(12), growthPct: 20 });
    expect(runway.projection.at(-1)!.year).toBe(2027);
    expect(runway.projection.at(-1)!.grantsNextYear).toBe(false);
  });

  it('survives a shrinking tenant: -100% growth zeroes income, it does not resurrect it', () => {
    const runway = patentRunway({
      currentYear: 2026,
      incomeByYear: new Map([[2025, M(5)]]),
      projectedClose: M(50),
      growthPct: -100,
    });
    // 2027's patent is refused on 2026's 50M, and nothing after that matters.
    expect(runway.firstYearWithoutPatent).toBe(2027);
    expect(runway.projection.at(-1)!.income).toBe('50000000.00');
  });

  it('never refuses a patent to a tenant whose income shrinks below the floor', () => {
    const runway = patentRunway({
      currentYear: 2026,
      incomeByYear: new Map([[2025, M(9)]]),
      projectedClose: M(9),
      growthPct: -10,
    });
    expect(runway.firstYearWithoutPatent).toBeNull();
  });
});

describe('retroactiveBreach — the other failure mode', () => {
  const yearStart = new Date('2026-01-01T00:00:00Z');
  const yearEnd = new Date('2027-01-01T00:00:00Z');

  it('dates the loss to the start of the PATENT, not of the year', () => {
    const patentStart = new Date('2026-04-01T00:00:00Z');
    const breach = retroactiveBreach({
      incomeToDate: M(12),
      projectedClose: M(24),
      limit: M(20),
      yearStart,
      yearEnd,
      now: new Date('2026-07-01T00:00:00Z'),
      patentStart,
      timeZone: 'UTC',
    });
    expect(breach.willBreach).toBe(true);
    expect(breach.lossEffectiveFrom).toBe('2026-04-01');
  });

  it('projects the day the limit falls', () => {
    // Half the year gone, 12M in: run rate 24M/yr, so 20M arrives at 20/24 of the year ≈ early November.
    const breach = retroactiveBreach({
      incomeToDate: M(12),
      projectedClose: M(24),
      limit: M(20),
      yearStart,
      yearEnd,
      now: new Date('2026-07-02T12:00:00Z'), // ~half the year
      patentStart: yearStart,
      timeZone: 'UTC',
    });
    expect(breach.projectedBreachDate).toMatch(/^2026-1[01]-/);
  });

  it('stops projecting once the limit is actually gone', () => {
    const breach = retroactiveBreach({
      incomeToDate: M(21),
      projectedClose: M(30),
      limit: M(20),
      yearStart,
      yearEnd,
      now: new Date('2026-07-01T00:00:00Z'),
      patentStart: yearStart,
      timeZone: 'UTC',
    });
    expect(breach.breached).toBe(true);
    expect(breach.projectedBreachDate).toBeNull(); // it is history now, not a forecast
    expect(breach.incomeAtRisk).toBe('30000000.00');
  });

  /**
   * Caught by an e2e test, and it is the very bug this module is about. The Moscow year begins at
   * 2025-12-31T21:00Z, so rendering that instant with `toISOString()` dated the loss of the patent
   * to 31 December — a day before the period it actually voids.
   */
  it('renders the loss date in the tenant\'s zone, not in UTC', () => {
    const mskYearStart = new Date('2025-12-31T21:00:00Z'); // 1 Jan 2026 00:00 +03:00
    const breach = retroactiveBreach({
      incomeToDate: M(21),
      projectedClose: M(30),
      limit: M(20),
      yearStart: mskYearStart,
      yearEnd: new Date('2026-12-31T21:00:00Z'),
      now: new Date('2026-07-01T00:00:00Z'),
      patentStart: mskYearStart,
      timeZone: 'Europe/Moscow',
    });
    expect(breach.lossEffectiveFrom).toBe('2026-01-01');
  });

  it('puts nothing at risk when the limit holds', () => {
    const breach = retroactiveBreach({
      incomeToDate: M(5),
      projectedClose: M(11),
      limit: M(20),
      yearStart,
      yearEnd,
      now: new Date('2026-07-01T00:00:00Z'),
      patentStart: yearStart,
      timeZone: 'UTC',
    });
    expect(breach.willBreach).toBe(false);
    expect(breach.incomeAtRisk).toBe('0.00');
  });

  it('scales the exposure to the part of the year the patent covers', () => {
    const breach = retroactiveBreach({
      incomeToDate: M(12),
      projectedClose: M(24),
      limit: M(20),
      yearStart,
      yearEnd,
      now: new Date('2026-07-01T00:00:00Z'),
      patentStart: new Date('2026-07-02T12:00:00Z'), // roughly the second half
      timeZone: 'UTC',
    });
    const atRisk = Number(breach.incomeAtRisk);
    expect(atRisk).toBeGreaterThan(11_500_000);
    expect(atRisk).toBeLessThan(12_500_000);
  });
});
