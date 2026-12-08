import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { blankToNull } from '../../common/ru-requisites';

export class DiscountReasonDto {
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  discountReason?: string | null;
}
