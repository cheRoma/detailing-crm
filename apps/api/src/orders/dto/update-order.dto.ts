import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEmpty, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min, ValidateBy, ValidateIf, ValidateNested } from 'class-validator';
import { OrderItemInputDto } from './create-order.dto';
import { DiscountReasonDto } from './discount-reason.dto';

class OrderDiscountDto extends DiscountReasonDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(100)
  @ValidateBy({
    name: 'oneDiscountUnit',
    validator: { validate: (_, args) => (args!.object as OrderDiscountDto).discountAmount === undefined },
  }, { message: 'Укажите скидку либо в процентах, либо в рублях' })
  discountPct?: number;
}

export class DeliveredDiscountDto extends OrderDiscountDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  expectedDiscount!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  expectedRemaining!: number;
}

export class UpdateOrderDto extends OrderDiscountDto {
  @IsOptional()
  @IsString()
  masterId?: string | null;

  @IsOptional()
  @IsIn(['IMMEDIATE', 'COMPANY_ACCOUNT'])
  settlement?: 'IMMEDIATE' | 'COMPANY_ACCOUNT';

  /**
   * Заметка визита УШЛА отсюда на свой маршрут (`PATCH /orders/:id/comment`), и поле объявлено
   * пустым намеренно — тем же приёмом, что `sizeClass` в `create-walk-in.dto.ts`.
   *
   * Причина ровно та, на которую указал Codex: вкладка, открытая до деплоя, шлёт `comment: ''`
   * вместе со скидкой. Под `whitelist: true` необъявленное поле выбросили бы МОЛЧА, а объявленное
   * по-старому — записали бы пустую строку и стёрли заметку, теперь уже и на брони. Объявленное
   * так — оно падает фразой, по которой видно, что делать.
   */
  @IsEmpty({ message: 'Обновите страницу: заметка сохраняется отдельно, кнопкой «Сохранить заметку»' })
  comment?: never;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items?: OrderItemInputDto[];
}
