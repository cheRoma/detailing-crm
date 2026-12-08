import type { Risk } from '@/lib/next-action';

/**
 * WHY a row is urgent. The only place this interface spends colour, and it obeys the file that governs
 * it: `--ok/--warn/--danger` are STATUS tokens, and a risk is a status the studio is in.
 *
 * `neutral` has no tone class on purpose — it is a fact, not an alarm («без мастера» is a normal state
 * for an order that is ten minutes old). A screen where every badge is orange is a screen nobody reads.
 */
export function RiskBadge({ risk }: { risk: Risk }) {
  return <span className={`risk${risk.tone === 'neutral' ? '' : ` ${risk.tone}`}`}>{risk.label}</span>;
}
