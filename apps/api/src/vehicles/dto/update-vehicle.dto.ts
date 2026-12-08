import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { blankToNull } from '../../common/ru-requisites';
import { CreateVehicleDto } from './create-vehicle.dto';

export class UpdateVehicleDto extends PartialType(OmitType(CreateVehicleDto, ['clientId'] as const)) {
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(500, { message: 'Заметка — не длиннее 500 символов.' })
  notes?: string | null;
}
