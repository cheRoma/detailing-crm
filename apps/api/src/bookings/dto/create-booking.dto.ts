import { Type } from 'class-transformer';
import { IsArray, IsDateString, IsDefined, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { ClientRefDto, VehicleRefDto } from '../../orders/dto/create-walk-in.dto';

/** Manual amount for an OPEN-price service on a booking (see BookingServicePrice). Rejected on a
    fixed service — mirrors OrderItemInputDto.price (create-order.dto.ts), the order-side twin. */
export class BookingOpenPriceDto {
  @IsString()
  serviceId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price: number;
}

export class CreateBookingDto {
  /** Optional cross-check: must match the post's branch. */
  @IsOptional()
  @IsString()
  branchId?: string;

  // Client and vehicle are each EITHER an existing id OR the fields to create one, resolved atomically
  // in the same transaction as the booking — the same shape the walk-in order accepts, so a brand-new
  // walk-in never has to be filed as a client before it can be booked.
  // @IsDefined rejects a missing ref up front (400), rather than letting `createByAdmin` dereference
  // `undefined.id` and 500 — e.g. an old caller still sending flat `clientId`/`vehicleId`, which the
  // validation whitelist strips before it reaches the service.
  @IsDefined()
  @ValidateNested()
  @Type(() => ClientRefDto)
  client: ClientRefDto;

  /**
   * Машины может не быть вовсе: клиент звонит и записывается, не называя автомобиль. Поэтому здесь
   * `@IsOptional()`, а не `@IsDefined()`, как у клиента, — у записи без клиента некому напомнить и
   * не с кем сверить, а без машины она прекрасно живёт до самой приёмки.
   *
   * Обязательной машина становится ровно в одном месте — `OrdersService.createFromBooking`.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => VehicleRefDto)
  vehicle?: VehicleRefDto;

  @IsOptional()
  @IsString()
  postId?: string;

  @IsOptional()
  @IsString()
  masterId?: string;

  @IsDateString()
  startsAt: string;

  // Optional explicit end; when omitted, derived from the sum of service durations.
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsArray()
  @IsString({ each: true })
  serviceIds: string[];

  // Optional parallel list: typed amounts for the open-price services among serviceIds. A service left
  // out here stays «цена по осмотру» — no BookingServicePrice row. serviceIds itself is unchanged shape.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BookingOpenPriceDto)
  openPrices?: BookingOpenPriceDto[];
}
