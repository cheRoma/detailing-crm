import { Body, Controller, Delete, Get, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { MAX_UPLOAD_BYTES, PhotosService } from '../photos/photos.service';
import { badRequestWithCode } from '../common/coded-exception';
import { ActsService } from './acts.service';
import { ActView, renderActPage } from './act-render';
import { AddDefectDto, CreateActDto, SignActDto } from './dto/act.dto';
import { inspectionVocabulary } from './inspection-zones';
import { ACT_CODES } from './act-error-codes';

/**
 * MASTER appears on every write here on purpose: «мастер или админ перед началом работ всё равно
 * делают акт осмотра». The service narrows them to their own order.
 */
@Controller()
export class ActsController {
  constructor(
    private readonly acts: ActsService,
    private readonly photos: PhotosService,
  ) {}

  /**
   * The inspection vocabulary, as the API validates it. The frontend renders its selects from this
   * instead of keeping a second copy: a zone the web offers and the API rejects is a 400 the admin
   * did nothing to deserve, and two dictionaries always drift.
   */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('acts/vocabulary')
  vocabulary() {
    return inspectionVocabulary();
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('orders/:orderId/acts')
  create(@CurrentUser() user: JwtPayload, @Param('orderId') orderId: string, @Body() dto: CreateActDto) {
    return this.acts.createDraft(user.orgId, orderId, dto.kind, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('orders/:orderId/acts')
  list(@CurrentUser() user: JwtPayload, @Param('orderId') orderId: string) {
    return this.acts.listForOrder(user.orgId, orderId, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/defects')
  addDefect(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: AddDefectDto) {
    return this.acts.addDefect(user.orgId, id, dto, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Delete('acts/:id/defects/:defectId')
  removeDefect(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Param('defectId') defectId: string) {
    return this.acts.removeDefect(user.orgId, id, defectId, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Delete('acts/:id')
  deleteDraft(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.acts.deleteDraft(user.orgId, id, viewer(user));
  }

  /**
   * Тот же документ, что клиент открывает по ссылке, но для печати из CRM — и БЕЗ записи просмотра.
   * `AcceptanceActView` отвечает на вопрос «получил ли клиент акт»; распечатка за стойкой не должна
   * отвечать на него за клиента (поднято Codex на ревью).
   *
   * Заголовки — те же, что у публичной страницы: страница одна, значит и защита у неё одна. CSP с
   * `script-src 'none'` здесь не формальность, а то же обещание, что документ ничего не исполняет.
   */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('acts/:id/print')
  async printable(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Res() res: Response) {
    const act = await this.acts.printableView(user.orgId, id, viewer(user));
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
      .send(renderActPage(act satisfies ActView));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  attachActMedia(@CurrentUser() user: JwtPayload, @Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequestWithCode('No file uploaded', ACT_CODES.NO_FILE_UPLOADED);
    return this.photos.attachToAct(user.orgId, id, viewer(user), file);
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/defects/:defectId/media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  attachDefectMedia(
    @CurrentUser() user: JwtPayload,
    @Param('defectId') defectId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequestWithCode('No file uploaded', ACT_CODES.NO_FILE_UPLOADED);
    return this.photos.attachToDefect(user.orgId, defectId, viewer(user), file);
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/finalize')
  finalize(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.acts.finalize(user.orgId, id, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/sign')
  sign(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SignActDto) {
    return this.acts.sign(user.orgId, id, dto.signatureMediaId, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/refuse')
  refuse(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.acts.refuse(user.orgId, id, viewer(user));
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('acts/:id/sent')
  markSent(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.acts.markSent(user.orgId, id, viewer(user));
  }

  /** Revoking a shared link is an org decision, not a master's. */
  @Roles('OWNER', 'ADMIN')
  @Post('acts/:id/revoke-share')
  revokeShare(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.acts.revokeShare(user.orgId, id, viewer(user));
  }
}

const viewer = (user: JwtPayload) => ({ role: user.role, userId: user.sub });
