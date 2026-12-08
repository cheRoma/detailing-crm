import { Body, Controller, Header, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ClientThrottlerGuard } from '../throttle/client-throttler.guard';
import { Request } from 'express';
import { Public } from '../auth/decorators';
import { parseIdempotencyKey } from '../common/idempotency';
import { BookingsService } from '../bookings/bookings.service';
import { OnlineBookingDto } from '../bookings/dto/online-booking.dto';
import { TelegramInitDataGuard } from './telegram-initdata.guard';
import { InitDataUser } from './init-data';
import { TelegramService } from './telegram.service';
import { onlineLimit } from '../bookings/online-limit';

@Controller('public')
@Public()
@UseGuards(ClientThrottlerGuard)
export class TelegramBookingsController {
  constructor(private readonly bookings: BookingsService, private readonly telegram: TelegramService) {}

  @UseGuards(TelegramInitDataGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(200)
  @Post(':orgSlug/telegram-contact')
  telegramContact(@Param('orgSlug') slug: string, @Req() req: Request & { tgUser: InitDataUser }) {
    return this.telegram.bookingContact(slug, String(req.tgUser.id));
  }

  @UseGuards(TelegramInitDataGuard)
  @Throttle(onlineLimit)
  @Header('Cache-Control', 'private, no-store')
  @Post(':orgSlug/telegram-online-bookings')
  telegramOnline(@Param('orgSlug') slug: string, @Req() req: Request & { tgUser: InitDataUser }, @Body() dto: OnlineBookingDto) {
    this.telegram.assertBookingOrg(slug);
    return this.bookings.createOnline(slug, dto, String(req.tgUser.id), parseIdempotencyKey(req.headers['idempotency-key']));
  }
}
