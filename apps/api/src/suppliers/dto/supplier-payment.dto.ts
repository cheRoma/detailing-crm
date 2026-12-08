import { IsIn, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export class CreateSupplierPaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsIn(['CASH', 'CARD', 'TRANSFER', 'SBP_QR'])
  method: PaymentMethod;

  @IsString()
  idempotencyKey: string;

  @IsOptional()
  @IsString()
  note?: string;
}
