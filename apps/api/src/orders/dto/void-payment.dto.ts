import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { blankToNull } from '../../common/ru-requisites';

export class VoidPaymentDto {
  @Transform(blankToNull)
  @IsString()
  @Length(1, 500)
  reason: string;
}
