import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

/** Неделя сотрудника: понедельник `ГГГГ-ММ-ДД` и, для оклада «за смену», число смен за неделю. */
export class WeekQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Неделя — дата понедельника ГГГГ-ММ-ДД, например 2026-11-17' })
  week: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(7)
  shifts?: number;
}
