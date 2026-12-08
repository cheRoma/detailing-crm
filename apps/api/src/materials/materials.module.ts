import { StockInputsController } from './stock-inputs.controller';
import { ServicesModule } from '../services/services.module';
import { PhotosModule } from '../photos/photos.module';
import { LowStockDigestService } from './low-stock-digest.service';
import { DeliveryStock } from './delivery-stock';
import { Global, Module } from '@nestjs/common';
import { MaterialsController } from './materials.controller';
import { MaterialsService } from './materials.service';
import { ConsumptionService } from './consumption.service';
import { AuditModule } from '../audit/audit.module';

@Global()
@Module({
  imports: [AuditModule, ServicesModule, PhotosModule],
  controllers: [MaterialsController, StockInputsController],
  providers: [DeliveryStock, MaterialsService, ConsumptionService],
  exports: [DeliveryStock],
})
export class MaterialsModule {
  static register(telegram: boolean) {
    return { module: MaterialsModule, providers: telegram ? [LowStockDigestService] : [] };
  }
}
