import type { ExecutionContext } from '@nestjs/common';

export const onlineLimit = {
  default: { limit: 5, ttl: 60_000, generateKey: (_ctx: ExecutionContext, tracker: string) => `online-bookings:${tracker}` },
};
