/**
 * Quote the service terms on unassigned work, in integer kopecks. Pay on assigned work comes
 * from the API: it includes individual rates, manual amounts and order-wide rounding.
 */

/** PCT / FIXED — the studio's cut; MASTER_FIXED — the masters' pool per unit of work (glass: 1 500 ₽). */
export type CutKind = 'PCT' | 'FIXED' | 'MASTER_FIXED';

/** A line item: its delivered STAMP (kind/value, null until delivery) over its service's LIVE cut. */
export interface CutItem {
  price: string;
  qty: number;
  masterStudioCutKind: CutKind | null;
  masterStudioCutValue: string | null;
  service: { masterStudioCutKind: CutKind; masterStudioCutValue: string };
}

/** «12000.50» → 1200050 kopecks. Anything past two places is dropped — the DB column is Decimal(…,2). */
function toKopecks(v: string): number {
  const [w, c = ''] = v.replace('-', '').split('.');
  const k = BigInt(w || '0') * 100n + BigInt((c + '00').slice(0, 2));
  return v.trim().startsWith('-') ? -Number(k) : Number(k);
}

/** 1200050 → «12000.50», the shape `money()` expects. Negatives (impossible here) floor to zero. */
function fromKopecks(k: number): string {
  const n = k < 0 ? 0 : Math.round(k);
  return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
}

export interface StudioSplit {
  /** money()-ready «X.XX» strings. */
  lineTotal: string;
  studioCut: string;
  masterPool: string;
}

/**
 * The studio's cut and the masters' pool for one line, from its EFFECTIVE cut: the delivered stamp if
 * present, else the service's live cut. Mirrors the server exactly — PCT rounds half-up, FIXED clamps
 * into the line, both floor at zero, and the pool is the line minus the cut, never negative.
 */
export function studioSplitOf(item: CutItem): StudioSplit {
  const kind = item.masterStudioCutKind ?? item.service.masterStudioCutKind;
  const value = item.masterStudioCutValue ?? item.service.masterStudioCutValue;
  const lineTotalK = toKopecks(item.price) * item.qty;

  const cutK =
    kind === 'MASTER_FIXED'
      ? // The pool is what is fixed: N per unit, clamped into the line; the studio keeps the rest.
        lineTotalK - Math.max(0, Math.min(toKopecks(value) * item.qty, lineTotalK))
      : Math.max(
          0,
          kind === 'FIXED'
            ? Math.min(toKopecks(value), lineTotalK)
            : Math.round((lineTotalK * Number(value)) / 100), // R2(lineTotal × value / 100), in kopecks
        );
  const poolK = Math.max(0, lineTotalK - cutK);

  return {
    lineTotal: fromKopecks(lineTotalK),
    studioCut: fromKopecks(cutK),
    masterPool: fromKopecks(poolK),
  };
}
