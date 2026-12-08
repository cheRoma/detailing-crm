import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PhotosService } from './photos.service';

/** Caps a single run at this many bucket-listing pages — same purpose as PhotoRetentionCron's
 *  MAX_BATCHES_PER_RUN: a healthy bucket never gets remotely close, and a run still ends even if
 *  `list`'s continuation token were ever to misbehave. */
const MAX_PAGES_PER_RUN = 1000;

/**
 * Sweeps object-storage keys that `photos` has no row for (ADR-001's "Известный след"). The mirror
 * image of `PhotoRetentionCron`: that one walks `photos` rows looking for objects to delete; this one
 * walks bucket keys looking for rows. Scheduled two hours apart on purpose — not because either reads
 * the other's output, but so an incident in one shows up in a distinct log window from the other.
 */
@Injectable()
export class PhotoOrphanSweepCron {
  private readonly logger = new Logger(PhotoOrphanSweepCron.name);
  constructor(private readonly photos: PhotosService) {}

  // 03:00 UTC = 06:00 MSK — two hours clear of PhotoRetentionCron (01:00 UTC), still quiet hours.
  @Cron('0 3 * * *')
  async tick(): Promise<void> {
    try {
      await this.sweep();
    } catch (e) {
      this.logger.warn(`photo orphan sweep failed: ${(e as Error).message}`);
    }
  }

  /** `now` is a parameter (not a constant) so a test can push it past the grace period without
   *  seeding objects a day old. */
  async sweep(now: Date = new Date()): Promise<void> {
    let scanned = 0;
    let deleted = 0;
    let skippedForeign = 0;
    let token: string | undefined;
    for (let i = 0; i < MAX_PAGES_PER_RUN; i++) {
      const result = await this.photos.sweepOrphans(now, token);
      scanned += result.scanned;
      deleted += result.deleted;
      skippedForeign += result.skippedForeign;
      token = result.continuationToken;
      if (!token) break;
    }
    this.logger.log(`photo orphan sweep: viewed ${scanned}, deleted ${deleted}, skipped ${skippedForeign} foreign-shaped`);
  }
}
