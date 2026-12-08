import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsString, ValidateNested } from 'class-validator';
import { OrderItemInputDto } from './create-order.dto';
import { DiscountReasonDto } from './discount-reason.dto';

/**
 * Work agreed after the order was opened ("приехал покрасить спойлер, в процессе добавилась
 * химчистка"). Additive only: it grows the bill, never shrinks it, so it stays legal after a
 * prepayment has been taken. Removing or re-pricing items remains frozen once money has changed hands.
 */
export class AppendItemsDto extends DiscountReasonDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];
}

/**
 * A whole complex agreed after the order was opened, same additive rule as AppendItemsDto: it only
 * ever grows the bill, so it stays legal after a prepayment. Called from the order card («＋ Добавить
 * работы») — until that screen shipped on 2026-09-03 this route had no caller at all.
 */
export class AppendComplexDto extends DiscountReasonDto {
  @IsString()
  bundleId: string;
}
