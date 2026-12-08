import { Type } from 'class-transformer';
import { IntakeChoiceDto } from '../../payroll/dto/select-admin.dto';
import { IsArray, IsInt, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

export class OrderItemInputDto {
  @IsString()
  serviceId: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  qty?: number;

  @IsOptional()
  @IsString()
  masterId?: string;

  /** Manual amount for an OPEN-price service only. Rejected on a fixed service. Snapshotted into
      OrderItem.price; the master's cut is computed off it, unchanged. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price?: number;
}

export class OrderBundleInputDto {
  @IsString()
  bundleId: string;
}

export class CreateOrderDto extends IntakeChoiceDto {
  /** Required when multi-branch is on; ignored (defaulted) when off. */
  @IsOptional()
  @IsString()
  branchId?: string;

  @IsString()
  clientId: string;

  @IsString()
  vehicleId: string;

  @IsOptional()
  @IsString()
  masterId?: string;

  // Not @ArrayNotEmpty(): an order may consist entirely of bundles, with items left empty. The "at
  // least one line total" invariant is enforced in OrdersService.create() over items+bundles combined.
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderBundleInputDto)
  bundles?: OrderBundleInputDto[];
}
