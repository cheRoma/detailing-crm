import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from './decorators';
import { JwtPayload } from './auth.service';
import { unauthorizedWithCode } from '../common/coded-exception';
import { AUTH_CODES } from './auth-error-codes';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const [scheme, token] = (req.headers.authorization ?? '').split(/\s+/);
    if (!token || !/^bearer$/i.test(scheme)) throw unauthorizedWithCode('Unauthorized', AUTH_CODES.TOKEN_MISSING);
    try {
      req.user = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: process.env.JWT_SECRET,
        algorithms: ['HS256'],
      });
    } catch {
      throw unauthorizedWithCode('Unauthorized', AUTH_CODES.TOKEN_INVALID);
    }
    return true;
  }
}
