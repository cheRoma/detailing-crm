import { Body, Controller, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { badRequestWithCode } from '../common/coded-exception';
import { PHOTO_CODES } from '../photos/photo-error-codes';
import { MAX_IMAGE_BYTES, PhotosService } from '../photos/photos.service';
import { SetNormsDto } from '../services/dto/service.dto';
import { ServicesService } from '../services/services.service';

@Controller()
@Roles('OWNER', 'ADMIN')
export class StockInputsController {
  constructor(private readonly services: ServicesService, private readonly photos: PhotosService) {}

  @Put('services/:id/norms')
  setNorms(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SetNormsDto) {
    return this.services.setNorms(user.orgId, id, dto);
  }

  /** Фото позиции склада. Заводят владелец и админ; смотрят все (см. `isMaterialPhoto`). */
  @Post('materials/:id/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }))
  uploadMaterialPhoto(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequestWithCode('No file uploaded', PHOTO_CODES.NO_FILE_UPLOADED);
    return this.photos.attachMaterialPhoto(user.orgId, id, user.sub, file);
  }
}
