import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { verifyInitData, InitDataUser } from './init-data';

/**
 * Gate for the public WRITE endpoints of the Mini App. The client sends `initData` in the
 * `X-Telegram-Init-Data` header; without a valid bot signature it's a 401. The showcase (GET) is
 * deliberately NOT behind this — its contents are not secret.
 */
@Injectable()
export class TelegramInitDataGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { tgUser?: InitDataUser }>();
    const initData = req.header('x-telegram-init-data');
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!initData || !token) throw new UnauthorizedException('Telegram authorization required');
    const r = verifyInitData(initData, token, 3600);
    // `user` is optional in Telegram's initData, but every write path keys off `tgUser.id`. Demand it
    // here so a signed-but-userless string is a clean 401, not a 500 on `req.tgUser!.id` downstream.
    if (!r.ok || !r.user) throw new UnauthorizedException('Invalid Telegram authorization');
    req.tgUser = r.user;
    return true;
  }
}
