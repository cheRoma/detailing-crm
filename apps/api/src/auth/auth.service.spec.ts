import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

/**
 * argon2 is deliberately expensive (64 MiB, several passes), and login verifies even for an unknown user
 * so timing does not leak who exists. On a CI runner shared with parallel jest workers and a loaded host
 * that took over Jest's 5 s default (24.11: these four tests failed three runs in a row, nothing else did).
 * The hashing stays real; it is done once per file and the file gets room for the verifies.
 */
jest.setTimeout(30_000);

describe('AuthService', () => {
  let service: AuthService;
  let passwordHash: string;
  beforeAll(async () => {
    passwordHash = await argon2.hash('secret');
  });
  const prisma = {
    user: { findUnique: jest.fn() },
    authSession: { create: jest.fn(), deleteMany: jest.fn() },
    $queryRaw: jest.fn(),
    // The session is inserted inside a transaction under the user-row lock; the mock runs it inline.
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  } as any;

  beforeEach(() => {
    process.env.JWT_SECRET = 's';
    process.env.JWT_REFRESH_SECRET = 'r';
    service = new AuthService(prisma, new JwtService());
    jest.clearAllMocks();
  });

  it('login returns token pair for valid credentials', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', orgId: 'o1', role: 'ADMIN', active: true, passwordHash });
    prisma.$queryRaw.mockResolvedValue([{ password_hash: passwordHash, active: true }]);
    prisma.authSession.create.mockResolvedValue({ id: 's1' });
    const res = await service.login('+7999', 'secret');
    expect(res.accessToken).toBeDefined();
    // `<session id>.<secret>`, and only a hash of the secret reaches the database.
    const [id, secret] = res.refreshToken.split('.');
    expect(id).toBe('s1');
    const stored = prisma.authSession.create.mock.calls[0][0].data;
    expect(stored.userId).toBe('u1');
    expect(stored.tokenHash).not.toContain(secret);
  });

  it('login rejects wrong password', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1', orgId: 'o1', role: 'ADMIN', active: true,
      passwordHash,
    });
    await expect(service.login('+7999', 'wrong')).rejects.toThrow(UnauthorizedException);
  });

  it('login rejects unknown or inactive user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.login('+7999', 'x')).rejects.toThrow(UnauthorizedException);
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', active: false, passwordHash: 'h' });
    await expect(service.login('+7999', 'x')).rejects.toThrow(UnauthorizedException);
  });

  it('login refuses when the password changed between the check and the lock', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', orgId: 'o1', role: 'ADMIN', active: true, passwordHash });
    prisma.$queryRaw.mockResolvedValue([{ password_hash: 'changed-meanwhile', active: true }]);
    await expect(service.login('+7999', 'secret')).rejects.toThrow(UnauthorizedException);
    expect(prisma.authSession.create).not.toHaveBeenCalled();
  });
});
