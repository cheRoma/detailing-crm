import { Module } from '@nestjs/common';
import { PhotoOrphanSweepCron } from './photo-orphan-sweep.cron';
import { PhotoRetentionCron } from './photo-retention.cron';
import { PhotosController } from './photos.controller';
import { PhotosService } from './photos.service';

@Module({
  controllers: [PhotosController],
  providers: [PhotosService, PhotoRetentionCron, PhotoOrphanSweepCron],
  exports: [PhotosService],
})
export class PhotosModule {}
