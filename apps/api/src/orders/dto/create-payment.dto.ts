import { IsIn, IsNumber, IsPositive } from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export class CreatePaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsIn(['CASH', 'CARD', 'TRANSFER', 'SBP_QR'])
  method: PaymentMethod;
}
