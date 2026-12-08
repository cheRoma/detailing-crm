import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { zonedDateString, zonedTimeToUtc } from '../reports/zoned-year';
import { TelegramService } from '../telegram/telegram.service';
import { MaterialsService } from './materials.service';

/** 09:00 on the studio's clock, not the server's. */
const DIGEST_HOUR = 9;

/**
 * The morning low-stock digest: once a day, what the instant threshold alerts cannot cover.
 *
 * The instant alerts are edge-triggered — they fire on the write-off that crosses the threshold and
 * never again. A message scrolled past yesterday evening is therefore lost for good. The digest is the
 * daily floor under that: whatever is still below its threshold gets named again in the morning.
 *
 * Registered by the Telegram module only.
 */
@Injectable()
export class LowStockDigestService {
  private readonly logger = new Logger(LowStockDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly materials: MaterialsService,
    private readonly telegram: TelegramService,
  ) {}

  // Gated on the bot being live: a token-less deployment must not CLAIM (and thereby permanently
  // suppress) a digest it could never deliver.
  @Cron(CronExpression.EVERY_HOUR)
  async tick(): Promise<void> {
    if (!this.telegram.enabled) return;
    try {
      await this.sweep();
    } catch (e) {
      this.logger.warn(`low-stock digest sweep failed: ${(e as Error).message}`);
    }
  }

  /** `now` is injectable so the tests can stand at any hour of any zone. */
  async sweep(now: Date = new Date()): Promise<void> {
    const orgs = await this.prisma.org.findMany({ select: { id: true, timezone: true, lowStockDigestOn: true } });

    for (const org of orgs) {
      // One tenant per iteration, and one tenant's failure stays inside that iteration. Without this
      // boundary a single bad row starves everyone: `Intl` throws `RangeError` on a malformed timezone
      // (`'Moscow'` instead of `'Europe/Moscow'` is one typo away), the throw escapes the whole sweep,
      // and every org ORDERED AFTER the broken one is skipped — silently, on every hourly tick, forever.
      // The same shape as the per-booking try/catch in `TelegramRemindersService`. The orgId in the log
      // is the only thread back to the offending row.
      try {
        const tz = org.timezone;
        // The studio's local day, not the server's: at 23:30 UTC it is already tomorrow in Vladivostok,
        // and it is tomorrow's digest they are owed.
        const today = zonedDateString(now, tz);
        if (org.lowStockDigestOn === today) continue;

        const [y, m, d] = today.split('-').map(Number);
        const nineAm = zonedTimeToUtc(y, m, d, DIGEST_HOUR, 0, 0, tz);
        // «Nine has PASSED», not «the hour is exactly nine». With strict equality a restart across the
        // 09:xx tick would eat the digest whole; this way the 10:00 tick still catches it. A late digest
        // beats a lost one.
        if (now.getTime() < nineAm.getTime()) continue;

        // Claim the day BEFORE reading stock or sending. The two failure modes are not symmetric: a crash
        // between claim and send costs exactly one digest (and the instant alerts still cover the rest of
        // the day), whereas sending before stamping would let a restart — or a second instance sweeping
        // concurrently — deliver the same list twice. A channel that repeats itself is a channel that
        // gets muted, and then the alerts that matter go unread too. The conditional update is the whole
        // lock: exactly one sweeper can move the row from «not today» to today.
        //
        // The NULL branch is not decoration. `NOT (col = 'today')` is NULL — never true — when the column
        // is NULL, so a plain `not` would refuse to claim for exactly the orgs that have never had a
        // digest: every org, on its first morning. The `IS NULL` arm is what lets day one happen.
        const claimed = await this.prisma.org.updateMany({
          where: { id: org.id, OR: [{ lowStockDigestOn: null }, { lowStockDigestOn: { not: today } }] },
          data: { lowStockDigestOn: today },
        });
        if (claimed.count !== 1) continue; // someone else already took today

        // The digest speaks the studio's stock language. SHELF has no quantities or thresholds — it names
        // what is LOW/OUT and not yet ordered; ACCOUNTING names what is below its min threshold.
        // An empty list stays silent (both notifiers return on an empty array) — and the day stays
        // claimed on purpose: there is nothing to say, and the instant alerts cover whatever runs out
        // later today.
        if ((await this.materials.stockMode(org.id)) === 'SHELF') {
          await this.telegram.notifyShelfDigest(org.id, await this.materials.shelfToBuy(org.id));
        } else {
          await this.telegram.notifyLowStock(org.id, await this.materials.lowStock(org.id));
        }
      } catch (e) {
        // This org loses today's digest — the accepted cost, already priced in by claim-first. What it
        // must NOT cost is anyone else's.
        this.logger.warn(`low-stock digest failed for org ${org.id}: ${(e as Error).message}`);
        continue;
      }
    }
  }
}
