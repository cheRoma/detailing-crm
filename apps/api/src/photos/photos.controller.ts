import {
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { MAX_IMAGE_BYTES, MAX_UPLOAD_BYTES, PhotosService } from './photos.service';
import { badRequestWithCode } from '../common/coded-exception';
import { PHOTO_CODES } from './photo-error-codes';

@Controller()
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  /** A master photographs the car they are working on, so MASTER is allowed here. */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Post('orders/:orderId/photos')
  // The limit lives in Multer so oversized bodies are rejected while streaming, not after we have
  // buffered them in memory. The service re-checks: defence in depth, and it also guards direct calls.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  upload(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequestWithCode('No file uploaded', PHOTO_CODES.NO_FILE_UPLOADED);
    return this.photos.attachToOrder(user.orgId, orderId, { role: user.role, userId: user.sub }, file);
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('orders/:orderId/photos')
  list(@CurrentUser() user: JwtPayload, @Param('orderId') orderId: string) {
    return this.photos.listForOrder(user.orgId, orderId, { role: user.role, userId: user.sub });
  }

  /**
   * Аватарка сотрудника. OWNER-only: карточка сотрудника принадлежит владельцу, и фотография
   * человека — часть тех же сведений, что дата рождения и должность.
   */
  @Roles('OWNER')
  @Post('users/:id/photo')
  // Предел КАРТИНКИ, а не общий: аватаркой не может быть стомегабайтное видео, и незачем буферизовать
  // его в памяти целиком, чтобы потом отказать. Отсекается на потоке.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }))
  uploadAvatar(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequestWithCode('No file uploaded', PHOTO_CODES.NO_FILE_UPLOADED);
    return this.photos.attachAvatar(user.orgId, id, user.sub, file);
  }

  /**
   * The link the admin pastes into a messenger. Signed and short-lived, never a public URL.
   * MASTER is allowed because they record act defects and must read back their own evidence;
   * `linkFor` narrows by the same order scope, so "their own" is enforced, not assumed.
   */
  /**
   * Байты фотографии — для экранов, которые её ПОКАЗЫВАЮТ. Ссылка (`/link`) остаётся для того, что
   * вставляют в мессенджер; в браузере она бесполезна, пока хранилище живёт на приватном имени.
   */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('photos/:id/raw')
  async raw(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Res() res: Response) {
    const { body, contentType } = await this.photos.bytesFor(user.orgId, id, {
      role: user.role,
      userId: user.sub,
    });
    res.setHeader('Content-Type', contentType ?? 'application/octet-stream');
    // Приватный снимок: кэшировать вправе только браузер того, кому его отдали.
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(body);
  }

  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('photos/:id/link')
  link(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.photos.linkFor(user.orgId, id, { role: user.role, userId: user.sub });
  }
}
