import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PhotosModule } from '../photos/photos.module';
import { ActsController } from './acts.controller';
import { PublicActsController } from './public-acts.controller';
import { ActsService } from './acts.service';

@Module({
  imports: [AuditModule, PhotosModule],
  controllers: [ActsController, PublicActsController],
  providers: [ActsService],
  // OrdersService calls assertDeliverable() from inside its delivery transaction.
  exports: [ActsService],
})
export class ActsModule {}
