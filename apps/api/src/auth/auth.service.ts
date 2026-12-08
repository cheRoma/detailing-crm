import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { unauthorizedWithCode } from '../common/coded-exception';
import { AUTH_CODES } from './auth-error-codes';

export interface JwtPayload {
  sub: string;
  orgId: string;
  role: 'OWNER' | 'ADMIN' | 'MASTER';
  /** The device session this access token was minted for — lets a password change spare the device
   *  that made it. Absent on tokens minted before 20.11.2026; those live 15 minutes at most. */
  sid?: string;
}

/** A session nobody has refreshed for this long is dead. Matches the refresh cookie's max-age. */
export const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

const sha256 = (s: string) => createHash('sha256').update(s).digest();

/**
 * Sessions are per DEVICE, and the refresh token is NOT rotated on use (20.11.2026).
 *
 * Before: one `refresh_token_hash` per user, rotated on every refresh. Two consequences, both seen in
 * the studio. Signing in on the phone overwrote the laptop's slot, so the laptop was thrown to the
 * login screen fifteen minutes later. And two requests of ONE browser that refreshed at the same
 * moment (a navigation plus a prefetch) raced: the loser presented the token the winner had just
 * rotated out, got 401, and the middleware deleted the cookies.
 *
 * Why not «rotation with a grace window» instead: the loser of the race still needs a token to put in
 * the cookie, and the winner's response may never land (the browser cancels a prefetch on navigation),
 * leaving the browser holding a token that dies when the window closes. A token that stays the same
 * for the life of the session has no race at all. What rotation buys — noticing a stolen token — is
 * worth little here: the token lives in an httpOnly cookie that only our own server reads, and a
 * device is cut off by deleting its row (sign-out, password change, deactivation).
 */
@Injectable()
export class AuthService {
  // Pre-computed argon2 hash of an unguessable dummy value; used to equalize
  // response time when the user does not exist (anti-enumeration).
  private static readonly DUMMY_HASH =
    '$argon2id$v=19$m=65536,t=3,p=4$yrEWTTQ77QlTSTXFgqNmKw$eDSsoLqdAZzT9WF2nrYiUdcST4c1rIZ9sLB9PImKaqM';

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(phone: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    const hash = user && user.active ? user.passwordHash : AuthService.DUMMY_HASH;
    const valid = await argon2.verify(hash, password).catch(() => false);
    if (!user || !user.active || !valid) {
      throw unauthorizedWithCode('Invalid credentials', AUTH_CODES.INVALID_CREDENTIALS);
    }
    const secret = randomBytes(32).toString('base64url');
    // Under the user-row lock that `UsersService.update` also takes, and with the hash RE-READ under it:
    // a login that verified the old password just before a password change (or a deactivation) must
    // not insert its session after that change has swept the sessions away (Codex, 20.11). Either the
    // login commits first and the change deletes its row, or the change commits first and this sees a
    // different hash and refuses.
    const session = await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ password_hash: string; active: boolean }>>`
        SELECT password_hash, active FROM users WHERE id = ${user.id} FOR UPDATE`;
      if (!row || !row.active || row.password_hash !== user.passwordHash) {
        throw unauthorizedWithCode('Invalid credentials', AUTH_CODES.INVALID_CREDENTIALS);
      }
      // Housekeeping on the one path that creates rows: this user's devices idle past the window go.
      await tx.authSession.deleteMany({
        where: { userId: user.id, lastUsedAt: { lt: new Date(Date.now() - SESSION_IDLE_MS) } },
      });
      return tx.authSession.create({
        data: { userId: user.id, tokenHash: sha256(secret).toString('hex') },
        select: { id: true },
      });
    });
    const accessToken = await this.signAccess({
      sub: user.id,
      orgId: user.orgId,
      role: user.role as JwtPayload['role'],
      sid: session.id,
    });
    return { accessToken, refreshToken: `${session.id}.${secret}` };
  }

  /**
   * A fresh access token for a live session. The refresh token comes back UNCHANGED (the web's
   * middleware re-sets the cookie with it, which slides the cookie's own expiry), so any number of
   * concurrent refreshes with it all succeed.
   */
  async refresh(refreshToken: string) {
    const session = await this.findLiveSession(refreshToken);
    if (!session) throw unauthorizedWithCode('Invalid refresh token', AUTH_CODES.INVALID_REFRESH_TOKEN);
    const { user } = session;
    // Role and org are read NOW, not copied from the old token: a demotion takes effect on the next refresh.
    const accessToken = await this.signAccess({
      sub: user.id,
      orgId: user.orgId,
      role: user.role as JwtPayload['role'],
      sid: session.id,
    });
    // `updateMany`: the row may have been revoked since it was read (sign-out, password change). Then
    // this refresh is refused rather than answered with a 500 — or with a token for a dead session.
    const touched = await this.prisma.authSession.updateMany({
      where: { id: session.id },
      data: { lastUsedAt: new Date() },
    });
    if (touched.count === 0) throw unauthorizedWithCode('Invalid refresh token', AUTH_CODES.INVALID_REFRESH_TOKEN);
    return { accessToken, refreshToken };
  }

  /**
   * Sign this device out. Idempotent and quiet: an unknown or already dead token is a successful
   * sign-out, not an error — the browser is clearing its cookies either way.
   */
  async logout(refreshToken: string): Promise<void> {
    const parsed = parseToken(refreshToken);
    if (!parsed) return;
    const row = await this.prisma.authSession.findUnique({
      where: { id: parsed.id },
      select: { tokenHash: true },
    });
    // Only the holder of the secret may end the session: knowing an id alone must not sign anyone out.
    if (!row || !hashMatches(row.tokenHash, parsed.secret)) return;
    await this.prisma.authSession.deleteMany({ where: { id: parsed.id } });
  }

  private async findLiveSession(refreshToken: string) {
    const parsed = parseToken(refreshToken);
    if (!parsed) return null;
    const session = await this.prisma.authSession.findUnique({
      where: { id: parsed.id },
      include: {
        user: { select: { id: true, orgId: true, role: true, active: true } },
      },
    });
    if (!session || !hashMatches(session.tokenHash, parsed.secret)) return null;
    if (!session.user.active) return null;
    if (Date.now() - session.lastUsedAt.getTime() > SESSION_IDLE_MS) return null;
    return session;
  }

  private signAccess(payload: JwtPayload) {
    return this.jwt.signAsync(payload, {
      secret: process.env.JWT_SECRET,
      expiresIn: '15m',
    });
  }
}

function parseToken(token: string): { id: string; secret: string } | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  return { id: token.slice(0, dot), secret: token.slice(dot + 1) };
}

function hashMatches(storedHex: string, secret: string): boolean {
  const stored = Buffer.from(storedHex, 'hex');
  const given = sha256(secret);
  return stored.length === given.length && timingSafeEqual(stored, given);
}
