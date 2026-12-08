import { LoyaltyMode } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class LoyaltyTermsDto {
  @IsEnum(LoyaltyMode)
  mode: LoyaltyMode;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(100)
  discountPct?: number;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  fullRedemption?: boolean;
}

export class AdjustLoyaltyDto {
  @IsIn(['CREDIT', 'DEBIT'])
  kind: 'CREDIT' | 'DEBIT';

  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  amount: string;

  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  reason: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  expiresOn?: string;
}
