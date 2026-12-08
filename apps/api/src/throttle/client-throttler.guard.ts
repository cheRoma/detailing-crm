import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientIpOf, rateLimitBucket } from '../common/client-ip';

/**
 * `ThrottlerGuard`, counting by the visitor rather than by the `web` container every request arrives
 * from (see `common/client-ip.ts`). Every public controller uses this one; the stock guard keys by
 * `req.ip`, which on the stand would be a single bucket for the whole internet. IPv6 counts per /64.
 */
@Injectable()
export class ClientThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return rateLimitBucket(clientIpOf(req as unknown as Request));
  }
}
