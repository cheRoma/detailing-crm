import { Module } from '@nestjs/common';
import { LoyaltyController } from '../loyalty/loyalty.controller';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';

@Module({
  controllers: [ClientsController, LoyaltyController],
  providers: [ClientsService, LoyaltyService],
})
export class ClientsModule {}
