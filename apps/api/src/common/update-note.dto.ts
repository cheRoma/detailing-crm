import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { blankToNull } from './ru-requisites';

/**
 * Заметка к визиту, одна и та же для брони и для заказа — поэтому DTO один, а не два одинаковых
 * класса в двух модулях: второй экземпляр — это то, как расходятся длина и текст ошибки.
 *
 * `blankToNull` (см. `ru-requisites.ts`) даёт «пустое поле = снять заметку»: пробелы и '' не доезжают
 * до базы, поэтому «заметки нет» означает ровно одно — NULL.
 */
export class UpdateNoteDto {
  @IsOptional()
  @Transform(blankToNull)
  @IsString({ message: 'Заметка должна быть текстом.' })
  @MaxLength(500, { message: 'Заметка — не длиннее 500 символов.' })
  comment?: string | null;
}
