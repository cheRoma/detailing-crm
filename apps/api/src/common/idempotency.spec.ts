import { BadRequestException } from '@nestjs/common';
import { idempotencyRequest, parseIdempotencyKey, requestHash } from './idempotency';

describe('parseIdempotencyKey', () => {
  it('a missing header is not an error: the old behaviour stays', () => {
    expect(parseIdempotencyKey(undefined)).toBeUndefined();
  });

  it('accepts a browser UUID', () => {
    expect(parseIdempotencyKey('3f2b8c1e-9a4d-4e0f-8b6a-2c7d9e1f0a3b')).toBe('3f2b8c1e-9a4d-4e0f-8b6a-2c7d9e1f0a3b');
  });

  it('refuses garbage rather than silently ignoring it', () => {
    for (const bad of ['', 'short', 'has space in it', 'x'.repeat(129), 'ключ-на-кириллице']) {
      expect(() => parseIdempotencyKey(bad)).toThrow(BadRequestException);
    }
  });
});

describe('requestHash', () => {
  it('ignores object key order — the same request serialised differently is the same request', () => {
    expect(requestHash({ items: [{ serviceId: 'a', qty: 1 }] })).toBe(requestHash({ items: [{ qty: 1, serviceId: 'a' }] }));
  });

  it('keeps array order and values significant', () => {
    const ab = requestHash({ items: [{ serviceId: 'a' }, { serviceId: 'b' }] });
    expect(ab).not.toBe(requestHash({ items: [{ serviceId: 'b' }, { serviceId: 'a' }] }));
    expect(requestHash({ items: [{ serviceId: 'a', qty: 1 }] })).not.toBe(requestHash({ items: [{ serviceId: 'a', qty: 2 }] }));
  });

  it('drops undefined fields exactly as the wire would', () => {
    expect(requestHash({ bundleId: 'x', note: undefined })).toBe(requestHash({ bundleId: 'x' }));
  });
});

describe('idempotencyRequest', () => {
  const ctx = { orgId: 'o', userId: 'u', scope: 'orders.appendItems', target: 'ord' };

  it('no key ⇒ no request object', () => {
    expect(idempotencyRequest(ctx, undefined, { items: [] })).toBeUndefined();
  });

  it('carries the scope, the target and the body hash', () => {
    const key = 'test-request';
    const req = idempotencyRequest(ctx, key, { items: [{ serviceId: 'a' }] });
    expect(req).toEqual({ ...ctx, key, requestHash: requestHash({ items: [{ serviceId: 'a' }] }) });
  });
});
