import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ClientThrottlerGuard } from '../throttle/client-throttler.guard';
import { BookingsService } from './bookings.service';
import { PublicBookingsController } from './public-bookings.controller';

it('an expired Mini App form gets an actionable 410 without a bot, database or side effects', async () => {
  const module = await Test.createTestingModule({
    controllers: [PublicBookingsController],
    providers: [
      { provide: BookingsService, useValue: {} },
    ],
  }).overrideGuard(ClientThrottlerGuard).useValue({ canActivate: () => true }).compile();
  const app = module.createNestApplication();
  await app.init();
  try {
    const res = await request(app.getHttpServer()).post('/public/test-org/booking-requests/structured').send({})
      .expect(410).expect('Cache-Control', /no-store/);
    expect(res.body.message).toContain('Откройте «Записаться»');
  } finally {
    await app.close();
  }
});
