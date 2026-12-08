import { Body, Controller, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { ClientThrottlerGuard } from '../throttle/client-throttler.guard';
import { Public } from '../auth/decorators';
import { BookingsService } from './bookings.service';
import { PublicRequestDto } from './dto/public-request.dto';
import { OnlineBookingDto } from './dto/online-booking.dto';

import { onlineLimit } from './online-limit';

@Controller('public')
@Public()
@UseGuards(ClientThrottlerGuard)
export class PublicBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  // 5 requests per minute per IP — enough for a real customer, hostile to floods.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':orgSlug/booking-requests')
  createRequest(@Param('orgSlug') orgSlug: string, @Body() dto: PublicRequestDto) {
    return this.bookings.createRequestBySlug(orgSlug, dto);
  }

  /** /zapis (Yandex Maps button): an INSTANT booking or a REQUEST, decided by the service. Same 5/min per address. */
  @Throttle(onlineLimit)
  @Post(':orgSlug/online-bookings')
  createOnline(@Param('orgSlug') orgSlug: string, @Body() dto: OnlineBookingDto) {
    return this.bookings.createOnline(orgSlug, dto);
  }

  // Already-open copies of the old Mini App need the same answer even after their signature expires.
  @SkipThrottle()
  @Header('Cache-Control', 'no-store')
  @HttpCode(410)
  @Post(':orgSlug/booking-requests/structured')
  retiredStructuredRequest() {
    return { message: 'Форма записи обновилась. Откройте «Записаться» в боте ещё раз.' };
  }
}
