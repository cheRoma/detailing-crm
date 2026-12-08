import { Global, Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { BundleOrdersController } from './bundle-orders.controller';
import { BundlesController } from './bundles.controller';
import { BundlesService } from './bundles.service';

@Global()
@Module({
  imports: [OrdersModule],
  controllers: [BundlesController, BundleOrdersController],
  providers: [BundlesService],
  exports: [BundlesService],
})
export class BundlesModule {}
