import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PhotosService, PruneCursor } from './photos.service';

const DEFAULT_BATCH = 500;

/** batch=500, so this caps a single night at 10 000 SCANNED rows — high enough that a healthy queue
 *  never hits it, and low enough that a stuck run still ends. */
const MAX_BATCHES_PER_RUN = 20;

/** Deletes photos whose retention period (`Photo.retainUntil`) has passed. */
@Injectable()
export class PhotoRetentionCron {
  private readonly logger = new Logger(PhotoRetentionCron.name);
  constructor(private readonly photos: PhotosService) {}

  // 01:00 UTC = 04:00 MSK — quiet hours, well clear of a working studio.
  @Cron('0 1 * * *')
  async tick(): Promise<void> {
    try {
      await this.sweep();
    } catch (e) {
      this.logger.warn(`photo retention sweep failed: ${(e as Error).message}`);
    }
  }

  /**
   * Pages through `pruneExpired` with its cursor, not by whether the last batch deleted anything.
   * A batch that is entirely undeletable rows still reports `scanned > 0` — stopping on that would
   * leave every healthy photo behind it unpruned forever, every single night. Only `scanned === 0`
   * (nothing due left past the cursor) means the queue is actually empty.
   *
   * `now`/`batch` are parameters (not constants) so a test can force a small batch without seeding
   * hundreds of photos to prove the pagination behaves.
   */
  async sweep(now: Date = new Date(), batch: number = DEFAULT_BATCH): Promise<void> {
    let total = 0;
    let cursor: PruneCursor | undefined;
    for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
      const result = await this.photos.pruneExpired(now, batch, cursor);
      total += result.deleted;
      if (result.scanned === 0) break;
      cursor = result.cursor;
    }
    this.logger.log(`photo retention: deleted ${total}`);
  }
}
