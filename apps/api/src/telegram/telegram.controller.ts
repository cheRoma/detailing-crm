import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { TelegramService } from './telegram.service';

@Controller('telegram')
@Roles('OWNER')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  /**
   * The `t.me` link that binds a staff member's Telegram to their CRM user. No `userId` ⇒ the caller
   * links themselves; a `userId` (in the same org) is the seam for a future staff list.
   */
  @Get('link')
  async link(@CurrentUser() user: JwtPayload, @Query('userId') userId?: string) {
    return { url: await this.telegram.linkUrlForUser(user.orgId, userId ?? user.sub) };
  }
}
