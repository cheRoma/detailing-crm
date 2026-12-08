import { Type } from 'class-transformer';
import { IsArray, IsNumber, IsOptional, IsString, IsPositive, MaxLength, ValidateNested } from 'class-validator';

export class DeliverMaterialDto {
  @IsString()
  materialId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  qty: number;
}

export class DeliverOrderDto {
  // When provided, replaces the norm-computed write-off entirely (master-corrected actuals).
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DeliverMaterialDto)
  materials?: DeliverMaterialDto[];

  // Before/after evidence photos captured at delivery.
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  photos?: string[];
}
