import { Module } from '@nestjs/common';
import { TelegramBookingsController } from '../telegram/telegram-bookings.controller';
import { BookingsModule } from './bookings.module';
import { PublicBookingsController } from './public-bookings.controller';
import { PublicShowcaseController } from './public-showcase.controller';

@Module({
  imports: [BookingsModule],
  controllers: [PublicBookingsController, PublicShowcaseController],
})
export class OnlineBookingModule {
  static register(telegram: boolean) {
    return { module: OnlineBookingModule, controllers: telegram ? [TelegramBookingsController] : [] };
  }
}
