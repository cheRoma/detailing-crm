import { Type } from 'class-transformer';
import {
  ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Min,
  ValidateNested,
} from 'class-validator';

export class BundleItemPriceDto {
  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;
}

export class BundleItemDto {
  @IsString()
  serviceId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BundleItemPriceDto)
  prices: BundleItemPriceDto[];
}

export class CreateBundleDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => BundleItemDto)
  items: BundleItemDto[];
}

export class UpdateBundleDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => BundleItemDto)
  items?: BundleItemDto[];

  /** Версия, на которой открыли форму. API вернёт 409, если комплекс с тех пор менялся (PATCH заменяет
   *  весь набор компонентов — правка на устаревшем чтении стёрла бы чужие изменения). См. services. */
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
