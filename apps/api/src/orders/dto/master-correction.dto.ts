import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Length, ValidateIf } from 'class-validator';
import { blankToNull } from '../../common/ru-requisites';

export class PreviewMasterCorrectionDto {
  @ValidateIf((_dto, value: unknown) => value !== null)
  @IsString()
  @IsNotEmpty()
  fromUserId: string | null;

  @IsString()
  @IsNotEmpty()
  toUserId: string;
}

export class ConfirmMasterCorrectionDto extends PreviewMasterCorrectionDto {
  @IsString()
  @IsNotEmpty()
  previewToken: string;

  @Transform(blankToNull)
  @IsString()
  @Length(1, 500, { message: 'Укажите причину исправления (до 500 символов).' })
  reason: string;
}
