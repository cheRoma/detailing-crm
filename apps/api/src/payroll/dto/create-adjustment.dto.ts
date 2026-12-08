import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { AdjustmentType } from '@prisma/client';

export class CreateAdjustmentDto {
  @IsString() userId: string;
  @IsEnum(AdjustmentType) type: AdjustmentType;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount: number;
  @IsOptional() @IsString() orderId?: string;
  @IsOptional() @IsString() note?: string;
}
