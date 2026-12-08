import { BookingStatus, Prisma } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { BOOKING_CODES } from './booking-error-codes';

/** Half-open overlap: [aStart, aEnd) intersects [bStart, bEnd). Touching edges do not overlap. */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Statuses whose bookings occupy their slot and therefore block conflicting bookings. */
export const SLOT_HOLDING_STATUSES: BookingStatus[] = ['CONFIRMED', 'ARRIVED'];

export type PostKind = 'WASH' | 'DETAILING';

/** Every pool, in the one order anybody may take more than one of their locks in. */
export const POST_KINDS: readonly PostKind[] = ['WASH', 'DETAILING'];

/**
 * Advisory-lock keys shared by the booking write paths and the config paths that change a pool
 * (post kind/active, service postKind). One spelling, so a config edit and a booking really contend
 * for the same lock. Lock order everywhere: post, then master, then pool(s) in `POST_KINDS` order.
 */
export const postLockKey = (orgId: string, postId: string) => `booking:post:${orgId}:${postId}`;
export const masterLockKey = (orgId: string, masterId: string) => `booking:master:${orgId}:${masterId}`;
export const kindPoolLockKey = (orgId: string, kind: PostKind) => `booking:kind:${orgId}:${kind}`;

/**
 * Take the pool lock of EVERY kind, in `POST_KINDS` order. For an edit that can move capacity or a
 * booking's type between pools: a booking in flight holds exactly one pool lock, so holding both makes
 * the edit and that booking strictly ordered whichever pool it turns out to belong to.
 */
export async function lockAllKindPools(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
  for (const kind of POST_KINDS) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${kindPoolLockKey(orgId, kind)}))`;
  }
}

/**
 * Bookings that still hold (or will hold) a slot: slot-holding status AND not over yet. The same set
 * availability and the conflict check count, restricted to what a config change can still break —
 * a finished visit keeps whatever kind it had, and nobody re-checks it.
 */
export function futureSlotHoldingWhere(now: Date = new Date()): Prisma.BookingWhereInput {
  return { status: { in: SLOT_HOLDING_STATUSES }, endsAt: { gt: now } };
}

/** «1 запись», «2 записи», «5 записей» — for the 409s that name how many bookings stand in the way. */
export function bookingsCount(n: number): string {
  return `${n} ${ruPlural(n, 'запись', 'записи', 'записей')}`;
}

/** «1 пост», «2 поста», «5 постов» — for the 409 that names what a pool would shrink to. */
export function postsCount(n: number): string {
  return `${n} ${ruPlural(n, 'пост', 'поста', 'постов')}`;
}

function ruPlural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  REQUEST: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['ARRIVED', 'CANCELLED', 'NO_SHOW'],
  ARRIVED: ['CANCELLED'],
  NO_SHOW: [],
  CANCELLED: [],
};

export function assertTransitionAllowed(from: BookingStatus, to: BookingStatus): void {
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    throw badRequestWithCode(`Illegal status transition ${from} -> ${to}`, BOOKING_CODES.ILLEGAL_STATUS_TRANSITION);
  }
}
