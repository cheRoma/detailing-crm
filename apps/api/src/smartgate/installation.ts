import type { Prisma } from '@prisma/client';

/** Existing installations keep their integration without changing their environment. */
export function smartgateInstalled(env = process.env): boolean {
  if (env.SMARTGATE_ENABLED !== undefined) return env.SMARTGATE_ENABLED === 'true';
  return Boolean(env.SMARTGATE_BASE_URL && env.SMARTGATE_LOGIN && env.SMARTGATE_PASSWORD && env.SMARTGATE_RESIDENT_ID);
}

export const passForCalendar = {
  gatePasses: {
    where: { status: { in: ['ISSUED', 'ARRIVED'] } },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { status: true, arrivedAt: true, scheduleEndAt: true },
  },
} satisfies Prisma.BookingInclude;
