import { Type } from 'class-transformer';
import { IntakeChoiceDto } from '../../payroll/dto/select-admin.dto';
import {
  IsArray,
  IsEmpty,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { IsRuPhone } from '../../common/phone';
import { OrderBundleInputDto, OrderItemInputDto } from './create-order.dto';

/**
 * A client created INLINE, in the same transaction as the order or the booking. `CreateBookingDto`
 * reuses this through `ClientRefDto`, so this is the ONE declaration of «a new client» that both the
 * order sheet and the booking sheet go through — which is exactly why the phone rule belongs here and
 * not copied into each.
 *
 * The «Мак» / «Че» row on the demo stand came through this door: someone typed a name and a phone into
 * the booking sheet and nothing objected.
 */
class NewClientDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  @IsRuPhone()
  phone?: string;

  @IsOptional()
  @IsIn(['INDIVIDUAL', 'COMPANY'])
  type?: 'INDIVIDUAL' | 'COMPANY';
}

class NewVehicleDto {
  @IsString()
  @IsNotEmpty()
  make: string;

  /**
   * Необязательна. У стойки часто известна только марка — «приеду на Тойоте», — и требовать вторым
   * полем то, чего человек не знает, значит запретить запись. Машина БЕЗ марки — не машина: этот
   * случай называется «записи без машины» (`Booking.vehicleId` null), а не пустым автомобилем.
   *
   * Пустая строка не сохраняется: в базу уходит `null`, чтобы «не знаем» и «стёрли» читались одним
   * способом. Печать имени идёт через `vehicleTitle()`.
   */
  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  plate?: string;

  @IsOptional()
  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass?: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

  // A tab left open across the deploy still posts the OLD key. Undeclared, `whitelist: true` would drop
  // it without a word, the class would read as omitted, and the car would default to «Легковой» — an
  // X5 priced from the passenger column, on an order nobody would think to re-check. Declared, it fails
  // loudly instead, in a sentence the admin at the counter can act on.
  @IsEmpty({ message: 'Обновите страницу: класс машины теперь выбирается заново' })
  sizeClass?: never;
}

/** Either an existing client's id or the fields to create one. The service enforces exactly one. */
export class ClientRefDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => NewClientDto)
  create?: NewClientDto;
}

export class VehicleRefDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => NewVehicleDto)
  create?: NewVehicleDto;
}

export class CreateWalkInDto extends IntakeChoiceDto {
  @IsOptional()
  @IsString()
  branchId?: string;

  @ValidateNested()
  @Type(() => ClientRefDto)
  client: ClientRefDto;

  @ValidateNested()
  @Type(() => VehicleRefDto)
  vehicle: VehicleRefDto;

  @IsOptional()
  @IsString()
  masterId?: string;

  // Not @ArrayNotEmpty(): an order may consist entirely of bundles, with items left empty. The "at
  // least one line total" invariant is enforced in OrdersService.create() over items+bundles combined
  // (see bare POST /orders — the same rule applies here).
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
