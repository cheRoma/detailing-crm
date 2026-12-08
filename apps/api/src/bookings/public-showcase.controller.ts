import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ClientThrottlerGuard } from '../throttle/client-throttler.guard';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { BookingsService } from './bookings.service';
import { notFoundWithCode } from '../common/coded-exception';
import { BOOKING_CODES } from './booking-error-codes';

/** Only ever the shape `showcaseServices` itself hands out (`showcase/<uuid>-ish.<ext>`, no nested
 * segments). Rejecting anything else here means a malformed key 404s before it ever reaches the DB
 * lookup or the storage driver — belt-and-braces alongside the org-scoped DB check in the service. */
const SHOWCASE_KEY_RE = /^showcase\/[A-Za-z0-9._-]+$/;

/** Mini App storefront: catalog + availability, no login. Read-only — the booking request itself is a separate endpoint. */
@Controller('public')
@Public()
@UseGuards(ClientThrottlerGuard)
export class PublicShowcaseController {
  constructor(private readonly bookings: BookingsService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':orgSlug/services')
  services(@Param('orgSlug') slug: string) {
    return this.bookings.showcaseServices(slug);
  }

  /** /zapis: services switched on for online booking, priced for every car class. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':orgSlug/booking-catalog')
  bookingCatalog(@Param('orgSlug') slug: string) {
    return this.bookings.onlineCatalog(slug);
  }

  /** /zapis: free slots for an INSTANT service only. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':orgSlug/online-availability')
  onlineAvailability(@Param('orgSlug') slug: string, @Query('serviceId') serviceId: string) {
    return this.bookings.onlineAvailability(slug, serviceId ?? '');
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':orgSlug/availability')
  availability(@Param('orgSlug') slug: string, @Query('serviceId') serviceId: string) {
    return this.bookings.availability(slug, serviceId);
  }

  /**
   * Streams a storefront photo's bytes. The bucket lives on a private docker network
   * (`minio:9000`) that a visitor's browser can never resolve, so the Mini App proxies photos
   * through here (and the web app's own `/m/img` route in front of it) instead of a presigned URL.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':orgSlug/image')
  async image(@Param('orgSlug') slug: string, @Query('key') key: string, @Res() res: Response) {
    if (!key || !SHOWCASE_KEY_RE.test(key)) throw notFoundWithCode('Image not found', BOOKING_CODES.IMAGE_NOT_FOUND);
    const { body, contentType } = await this.bookings.showcaseImage(slug, key);
    res.setHeader('Content-Type', contentType ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.send(body);
  }
}
