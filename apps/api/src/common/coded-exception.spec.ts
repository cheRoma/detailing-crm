import {
  badRequestWithCode,
  conflictWithCode,
  forbiddenWithCode,
  notFoundWithCode,
  unauthorizedWithCode,
} from './coded-exception';
import { ACT_CODES } from '../acts/act-error-codes';
import { ORDER_CODES } from '../orders/order-error-codes';
import { AUTH_CODES } from '../auth/auth-error-codes';

/**
 * The comment on `ErrorCode` claims a typo at a call site fails to compile. That claim is only true
 * while `code` is typed as `ErrorCode` and not `<C extends string>` (which infers a type FROM the
 * typo and happily accepts it) — a regression a runtime assertion could never see, since the typo'd
 * call still executes fine as plain JS. `@ts-expect-error` is the only tool that checks the CLAIM
 * rather than the runtime behaviour: ts-jest type-checks this file on every run, and an
 * `@ts-expect-error` with nothing to suppress is itself a compile error ("Unused '@ts-expect-error'
 * directive") — so if the narrowing ever regresses back to accepting any string, this file fails to
 * build rather than staying silently green.
 */
describe('coded exception helpers narrow `code` to a known ErrorCode', () => {
  it('accepts a real code and builds the expected status', () => {
    expect(badRequestWithCode('x', ACT_CODES.NO_WORK).getStatus()).toBe(400);
    expect(conflictWithCode('x', ACT_CODES.DRAFT_ALREADY_OPEN).getStatus()).toBe(409);
    expect(notFoundWithCode('x', ACT_CODES.ACT_NOT_FOUND).getStatus()).toBe(404);
    expect(forbiddenWithCode('x', ORDER_CODES.DISCOUNT_NEEDS_OWNER).getStatus()).toBe(403);
  });

  it('accepts a code from a second module — the union really is a union, not just the first module in it', () => {
    expect(badRequestWithCode('x', ORDER_CODES.NOT_READY_TO_DELIVER).getStatus()).toBe(400);
    expect(conflictWithCode('x', ORDER_CODES.SENT_INVOICE).getStatus()).toBe(409);
    expect(notFoundWithCode('x', ORDER_CODES.NOT_FOUND).getStatus()).toBe(404);
  });

  it('unauthorizedWithCode builds a 401 with the same body shape as the other helpers', () => {
    const e = unauthorizedWithCode('Invalid credentials', AUTH_CODES.INVALID_CREDENTIALS);
    expect(e.getStatus()).toBe(401);
    expect(e.getResponse()).toEqual({ statusCode: 401, message: 'Invalid credentials', code: 'AUTH_INVALID_CREDENTIALS' });
  });

  it('refuses a code that is not in the union — a typo must fail to compile, not ship', () => {
    // @ts-expect-error — 'ACTS_TYPO' is not a member of ErrorCode. If this stops erroring, `code` has
    // regressed to accepting any string and the whole point of this file is gone.
    badRequestWithCode('x', 'ACTS_TYPO');
    // @ts-expect-error — same guard on the other helpers; each has its own signature to narrow.
    conflictWithCode('x', 'ACTS_TYPO');
    // @ts-expect-error — same guard.
    notFoundWithCode('x', 'ACTS_TYPO');
    // @ts-expect-error — same guard, and the same typo shape a real `ORDERS_` code could have.
    forbiddenWithCode('x', 'ORDERS_TYPO');
    // @ts-expect-error — same guard on the 401 helper.
    unauthorizedWithCode('x', 'AUTH_TYPO');
  });
});
