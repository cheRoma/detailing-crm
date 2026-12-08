import { createHash } from 'node:crypto';
import { Logger, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { badRequestWithCode, conflictWithCode } from './coded-exception';
import { COMMON_CODES } from './common-error-codes';

/**
 * `Idempotency-Key` for ADDITIVE writes — the ones where a blind retry is new work, not the same work.
 *
 * Both an appended service and a partial payment can fit twice if the connection drops after commit.
 * The key identifies the attempt, so a later intentional payment of the same amount is still accepted.
 *
 * HOW A CALLER USES IT (see `OrdersService.appendItems`):
 *   1. `findReplay(this.prisma, req)` BEFORE any validation. A request that already went through must
 *      get its answer even if the world changed since (the order was delivered in between: the append
 *      DID happen, and answering «заказ выдан» would tell the admin it did not).
 *   2. Take the caller's own row lock, then `findReplay(tx, req)` AGAIN, inside the transaction. Two
 *      twins racing on one order serialise on that lock; the second one wakes up after the first
 *      committed, sees its row (READ COMMITTED reads the latest commit per statement) and replays.
 *   3. Do the work, then `recordOutcome(tx, req, result)` in the SAME transaction. Key and work commit
 *      or roll back together; a refused request stores nothing and may simply be retried.
 *   4. After commit, `pruneExpired(this.prisma, orgId)` — best effort, never fails the request.
 *
 * No header ⇒ no request object ⇒ the caller behaves exactly as before. A tab opened before the
 * deploy sends no key and must keep working.
 */

/** How long a key answers for itself. A retry is seconds to minutes away; two days is generous. */
export const IDEMPOTENCY_TTL_MS = 48 * 60 * 60 * 1000;

export interface IdempotencyRequest {
  orgId: string;
  userId: string;
  key: string;
  /** Which route — `orders.appendItems`. The same key on another route is a different request. */
  scope: string;
  /** The route's subject — the order id. */
  target: string;
  /** sha256 of the canonical request body. */
  requestHash: string;
}

// A UUID from the browser, but any opaque token of sane length is accepted: the key is the client's,
// its format is the client's business. What we refuse is garbage and absurd length.
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,128}$/;

/** `undefined` for a missing header (old behaviour); 400 for one that is present but malformed. */
export function parseIdempotencyKey(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !KEY_FORMAT.test(value)) {
    throw badRequestWithCode('Invalid Idempotency-Key header', COMMON_CODES.IDEMPOTENCY_KEY_INVALID);
  }
  return value;
}

/** Key order must not matter: `{a,b}` and `{b,a}` are the same request. Array order does matter. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

export function requestHash(body: unknown): string {
  // Round-trip through JSON first: a validated DTO is a class instance, and `undefined` fields must
  // vanish exactly as they would on the wire.
  const plain = body === undefined ? null : JSON.parse(JSON.stringify(body));
  return createHash('sha256').update(JSON.stringify(canonical(plain))).digest('hex');
}

/** Build the request for a keyed call, or `undefined` when the client sent no key. */
export function idempotencyRequest(
  ctx: { orgId: string; userId: string; scope: string; target: string },
  rawKey: string | string[] | undefined,
  body: unknown,
): IdempotencyRequest | undefined {
  const key = parseIdempotencyKey(rawKey);
  if (!key) return undefined;
  return { ...ctx, key, requestHash: requestHash(body) };
}

type Db = PrismaService | Prisma.TransactionClient;

/**
 * The stored outcome when this exact request already went through, `null` when it did not.
 * The same key with a different route, subject or body is refused with 422: replaying it would answer
 * a question nobody asked, and executing it would reuse a key the client believes is spent.
 */
export async function findReplay(db: Db, req: IdempotencyRequest): Promise<{ result: Prisma.JsonValue } | null> {
  const row = await db.idempotencyKey.findUnique({ where: { orgId_key: { orgId: req.orgId, key: req.key } } });
  if (!row) return null;
  if (row.createdAt.getTime() < Date.now() - IDEMPOTENCY_TTL_MS) {
    // Expired and not yet pruned: it answers for nothing, and it must not block the insert either.
    await db.idempotencyKey.deleteMany({ where: { id: row.id } });
    return null;
  }
  if (row.scope !== req.scope || row.target !== req.target || row.requestHash !== req.requestHash) {
    throw new UnprocessableEntityException('Idempotency-Key was already used for a different request');
  }
  return { result: row.result };
}

/** Write the key in the caller's transaction, next to the work it guards. */
export async function recordOutcome(tx: Prisma.TransactionClient, req: IdempotencyRequest, result: Prisma.InputJsonValue): Promise<void> {
  try {
    await tx.idempotencyKey.create({
      data: {
        orgId: req.orgId,
        userId: req.userId,
        key: req.key,
        scope: req.scope,
        target: req.target,
        requestHash: req.requestHash,
        result,
      },
    });
  } catch (e) {
    // Only reachable when the twin did NOT serialise on the caller's lock — the same key on two
    // different orders at the same instant. The whole transaction rolls back; a retry then finds the
    // winner's row and gets a definite answer (replay or 422).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflictWithCode(
        'A request with the same Idempotency-Key arrived at the same time — retry',
        COMMON_CODES.IDEMPOTENCY_KEY_RACE,
      );
    }
    throw e;
  }
}

const logger = new Logger('Idempotency');

/**
 * Drop this org's expired keys. Runs AFTER the write committed and outside its transaction: two
 * concurrent writes pruning the same rows inside their transactions could deadlock each other and fail
 * a request over housekeeping. Failure here is logged and swallowed — the next write prunes again.
 */
export async function pruneExpired(db: PrismaService, orgId: string): Promise<void> {
  try {
    await db.idempotencyKey.deleteMany({ where: { orgId, createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_MS) } } });
  } catch (e) {
    logger.warn(`pruning expired keys failed: ${(e as Error).message}`);
  }
}
