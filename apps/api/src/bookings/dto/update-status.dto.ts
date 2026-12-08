import { IsIn } from 'class-validator';
import { BookingStatus } from '@prisma/client';
import { IntakeChoiceDto } from '../../payroll/dto/select-admin.dto';

export class UpdateStatusDto extends IntakeChoiceDto {
  @IsIn(['REQUEST', 'CONFIRMED', 'ARRIVED', 'NO_SHOW', 'CANCELLED'])
  status: BookingStatus;
}
