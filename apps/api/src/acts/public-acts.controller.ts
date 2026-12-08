import { Controller, Get, Headers, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ClientThrottlerGuard } from '../throttle/client-throttler.guard';
import { Public } from '../auth/decorators';
import { clientIpOf } from '../common/client-ip';
import { ActsService } from './acts.service';
import { ActView, renderActPage } from './act-render';

/**
 * The link the client receives. In the refusal branch there is no signature at all, so this page is
 * the evidence: «клиенту просто приходит готовый документ или ссылка на документ с фото и
 * видеофиксацией дефектов автомобиля».
 *
 * It serves HTML, because a person opens it. `?format=json` keeps the raw shape for the admin
 * frontend, so both read one view model instead of two that drift apart.
 */
@Controller('public')
@Public()
@UseGuards(ClientThrottlerGuard)
export class PublicActsController {
  constructor(private readonly acts: ActsService) {}

  // The token is a 256-bit secret; the throttle is against scanning, not against the client re-reading
  // their own act. Each read touches an AcceptanceActView row, so this also bounds that write.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('acts/:token')
  async view(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('format') format?: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    // The visitor, not the `web` container in front of us: this row is evidence of who opened the act.
    const act = await this.acts.publicView(token, clientIpOf(req), userAgent ?? null);

    if (format === 'json') {
      res.json(act);
      return;
    }

    // Every value on this page was typed by an admin, and every reader is anonymous. The renderer
    // escapes; this stops a script from running even if it one day stops escaping. Media comes from
    // presigned storage URLs — the only remote origin the page is allowed to touch.
    res
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header(
        'Content-Security-Policy',
        [
          "default-src 'none'",
          "script-src 'none'",
          "style-src 'unsafe-inline'",
          "img-src 'self' data: https: http://localhost:* http://127.0.0.1:*",
          "media-src 'self' https: http://localhost:* http://127.0.0.1:*",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
      )
      // No cast. `publicView` returns the view model the renderer expects; when it stops doing so,
      // this line must fail to compile rather than at a client's browser.
      .send(renderActPage(act satisfies ActView));
  }
}
