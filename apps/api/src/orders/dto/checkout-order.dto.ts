import { IsBoolean, IsNumber, IsOptional, Matches, Min, ValidateIf } from 'class-validator';

/**
 * Cash and card create payments. Bonus is a separate, exact decimal amount debited from the ledger.
 */
export class CheckoutOrderDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cash?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  card?: number;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/, { message: 'Укажите бонусы неотрицательной суммой с точностью до копейки' })
  bonus?: string;

  @IsBoolean()
  deliver: boolean;
}
