import { IsDateString, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class PayPayoutDto {
  // conservative cap well under the Decimal(12,2) limit; blocks overflow → 400 not 500
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000000) paid: number;
  @IsOptional() @IsDateString() paidAt?: string;
}
