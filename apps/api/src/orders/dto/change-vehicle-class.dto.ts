import { IsIn } from 'class-validator';
import { DiscountReasonDto } from './discount-reason.dto';

export class ChangeVehicleClassDto extends DiscountReasonDto {
  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';
}
