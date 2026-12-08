import { IsIn } from 'class-validator';
import { OrderStatus } from '@prisma/client';

export class UpdateOrderStatusDto {
  @IsIn(['NEW', 'IN_PROGRESS', 'READY', 'DELIVERED'])
  status: OrderStatus;
}
