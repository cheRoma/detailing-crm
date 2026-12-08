import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { blankToNull } from '../../common/ru-requisites';

export class OrderExpenseRowDto {
  @IsIn(['PAY', 'FILM', 'OTHER'])
  kind: 'PAY' | 'FILM' | 'OTHER';

  /** Required for PAY, forbidden otherwise — checked in the service (one rule, one message). */
  @IsOptional()
  @IsString()
  userId?: string | null;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

/** The whole «Расходы» list of an order, replaced at once. Empty = back to the automatic split. */
export class SetOrderExpensesDto {
  @IsArray({ message: 'Обновите карточку заказа перед сохранением расходов.' })
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  expectedRowIds: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderExpenseRowDto)
  rows: OrderExpenseRowDto[];
}
