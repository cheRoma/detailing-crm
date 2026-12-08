import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module';
import { OrdersModule } from '../orders/orders.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

// OrdersModule: отметка «Прибыл» сама открывает заказ, когда его есть из чего собрать
// (`BookingsService.openOrderOnArrival`). Цикла нет — `OrdersService` про брони не знает, он трогает
// их только SQL-локом, а `TelegramModule`, который импортирует этот модуль, объявлен @Global() и
// никем не импортируется обратно.
@Module({
  imports: [BranchesModule, OrdersModule],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
