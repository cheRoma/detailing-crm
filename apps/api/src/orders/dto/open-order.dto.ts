import { Type } from 'class-transformer';
import { IntakeChoiceDto } from '../../payroll/dto/select-admin.dto';
import { IsArray, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

/** One open-price service on the booking, priced by the admin at the moment the order is opened. */
class OpenPriceEntry {
  @IsString()
  serviceId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price: number;
}

/**
 * Amounts for any booking open-price line that wasn't already priced at booking time.
 * Optional: a booking whose open lines are all already priced (via BookingServicePrice)
 * needs no body at all.
 */
export class OpenOrderDto extends IntakeChoiceDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpenPriceEntry)
  openPrices?: OpenPriceEntry[];
}
