import { Module } from '@nestjs/common';
import { ActsModule } from '../acts/acts.module';
import { BranchesModule } from '../branches/branches.module';
import { PhotosModule } from '../photos/photos.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { AuditModule } from '../audit/audit.module';
import { MasterCorrectionService } from './master-correction.service';

@Module({
  imports: [AuditModule, ActsModule, BranchesModule, PhotosModule],
  controllers: [OrdersController],
  providers: [OrdersService, MasterCorrectionService],
  exports: [OrdersService],
})
export class OrdersModule {}
