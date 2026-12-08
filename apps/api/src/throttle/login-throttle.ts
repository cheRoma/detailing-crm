import { applyDecorators, ExecutionContext, Inject, Injectable, SetMetadata, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerStorage, type ThrottlerOptions } from '@nestjs/throttler';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { clientIpOf, rateLimitBucket } from '../common/client-ip';
import { ClientThrottlerGuard } from './client-throttler.guard';
import { MemoryThrottlerStorage } from './memory-throttler.storage';

/**
 * PASSWORD GUESSING AT THE DOOR — two counters, because there are two ways to guess.
 *
 *   · by ADDRESS (an IPv6 /64 counts as one): one machine walking through many phones. Counts FAILED attempts only — a success hands
 *     its hit back (`LoginAttempts.succeeded`). Counting successes would lock out a studio whose staff
 *     share one NAT for merely logging in, and it would starve every e2e spec that logs in per test.
 *   · by PHONE: many machines taking turns at one account. Counts every attempt; a success forgets
 *     the number outright.
 *
 * The numbers (both overridable by env, both per 15 minutes):
 *   · 10 per phone. An admin at the counter who fumbled the password three times has seven left; one
 *     who burned all ten waits at most 15 minutes, never an hour. For a guesser that is ~40 an hour on
 *     one account against a password of six characters or more.
 *   · 20 per address — above the phone limit, so one person's typos trip the phone counter first and
 *     the message names the account, not the whole office.
 * The block lasts one window from the attempt that crossed the line; then the count starts over.
 *
 * The price, stated: someone who knows a phone can keep it locked by guessing badly on purpose. Its
 * existing sessions keep refreshing (`/auth/refresh` is not limited), so nobody is thrown out — they
 * just cannot sign in on a NEW device until the window lapses.
 */

const LOGIN_ROUTE = Symbol('loginThrottle');
export const LOGIN_BY_IP = 'login-ip';
export const LOGIN_BY_PHONE = 'login-phone';

export interface LoginThrottleConfig {
  windowMs: number;
  ipLimit: number;
  phoneLimit: number;
}

function positiveInt(name: string, fallback: number, env: NodeJS.ProcessEnv): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got «${raw}»`);
  return n;
}

export function loginThrottleConfig(env: NodeJS.ProcessEnv = process.env): LoginThrottleConfig {
  return {
    windowMs: positiveInt('LOGIN_THROTTLE_WINDOW_MS', 15 * 60_000, env),
    ipLimit: positiveInt('LOGIN_THROTTLE_IP_LIMIT', 20, env),
    phoneLimit: positiveInt('LOGIN_THROTTLE_PHONE_LIMIT', 10, env),
  };
}

export function isLoginRoute(ctx: ExecutionContext): boolean {
  return Reflect.getMetadata(LOGIN_ROUTE, ctx.getHandler()) === true;
}

/** Hashed: the phone is whatever the caller typed, and a key should not grow with it. Exact, not
 * canonicalised — `findUnique({ phone })` is exact too, so only the exact string can ever succeed. */
function phoneTracker(phone: unknown): string | null {
  return typeof phone === 'string' && phone !== '' ? createHash('sha256').update(phone).digest('hex') : null;
}

const phoneOf = (ctx: ExecutionContext): unknown => ctx.switchToHttp().getRequest<Request>().body?.phone;
const loginKey = (throttler: string, tracker: string) => `${throttler}:${tracker}`;

/** The two login throttlers. Registered app-wide (the guard only knows module-level names), and inert
 * everywhere except a handler marked `@LoginThrottle()`. */
export function loginThrottlers(cfg: LoginThrottleConfig): ThrottlerOptions[] {
  const common = { ttl: cfg.windowMs, blockDuration: cfg.windowMs, generateKey: (_c: ExecutionContext, t: string, n: string) => loginKey(n, t) };
  return [
    {
      ...common,
      name: LOGIN_BY_IP,
      limit: cfg.ipLimit,
      skipIf: (ctx) => !isLoginRoute(ctx),
      getTracker: (req) => rateLimitBucket(clientIpOf(req as Request)),
    },
    {
      ...common,
      name: LOGIN_BY_PHONE,
      limit: cfg.phoneLimit,
      // No phone, no guess to count: the DTO turns such a body away before any password is checked.
      skipIf: (ctx) => !isLoginRoute(ctx) || phoneTracker(phoneOf(ctx)) === null,
      getTracker: (req) => phoneTracker((req as Request).body?.phone)!,
    },
  ];
}

/**
 * English, like every API message; `apps/web/src/lib/messages.ts` has the Russian by formula. Minutes,
 * rounded up, never zero — «try again in 0 min» would read as «now», and now it still refuses.
 */
export function loginThrottleMessage(secondsLeft: number): string {
  return `Too many login attempts. Try again in ${Math.max(1, Math.ceil(secondsLeft / 60))} min`;
}

/** The login route's whole limit: both counters on, the storefront's `default` off. */
export const LoginThrottle = () =>
  applyDecorators(SetMetadata(LOGIN_ROUTE, true), SkipThrottle({ default: true }), UseGuards(ClientThrottlerGuard));

@Injectable()
export class LoginAttempts {
  private readonly storage: MemoryThrottlerStorage;

  constructor(@Inject(ThrottlerStorage) storage: ThrottlerStorage) {
    // The give-back below is what makes the address counter count failures only. Silently skipping it on
    // some other storage would turn the limit into a lockout for every office behind one NAT.
    if (!(storage instanceof MemoryThrottlerStorage)) throw new Error('LoginAttempts needs MemoryThrottlerStorage');
    this.storage = storage;
  }

  /** Called after a correct password — the guard counted the attempt before anyone knew. */
  succeeded(req: Request, phone: string) {
    this.storage.release(loginKey(LOGIN_BY_IP, rateLimitBucket(clientIpOf(req))));
    const tracker = phoneTracker(phone);
    if (tracker) this.storage.reset(loginKey(LOGIN_BY_PHONE, tracker));
  }
}
