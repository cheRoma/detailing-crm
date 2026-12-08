import { IsISO8601, IsString } from 'class-validator';

export class CreateInvoiceDto {
  @IsString()
  clientId: string;

  @IsISO8601({ strict: false })
  periodStart: string;

  @IsISO8601({ strict: false })
  periodEnd: string;
}
