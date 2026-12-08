import { IsIn } from 'class-validator';
import { InvoiceStatus } from '@prisma/client';

export class InvoiceStatusDto {
  @IsIn(['DRAFT', 'SENT', 'PAID'])
  status: InvoiceStatus;
}
