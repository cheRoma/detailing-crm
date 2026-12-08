import { IsDateString, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

export class ClosePayoutDto {
  @IsString() userId: string;
  @IsDateString() periodStart: string;
  @IsDateString() periodEnd: string;
  // Потолок тот же, что у превью (`MonthQueryDto.shifts`). Без него необратимый маршрут принимал
  // бы число смен, которое витрина отвергает: свод начислил бы ставку × нелепицу, а отменить нельзя.
  @IsOptional() @IsInt() @Min(0) @Max(366) shiftsCount?: number;
}

export class CloseWeekDto {
  @IsString() userId: string;
  @IsString() week: string;
  @IsOptional() @IsInt() @Min(0) @Max(7) shiftsCount?: number;
}

/**
 * Закрыть КАЛЕНДАРНЫЙ месяц. Отдельный DTO, а не поле в `ClosePayoutDto`, чтобы не появилось два
 * способа сказать одно и то же и вопрос «что победит, если пришли оба».
 *
 * Существует ради одного: границы месяца обязаны считаться В ОДНОМ месте. Кнопка на экране говорит
 * «закрыть июль» — пусть и запрос говорит «июль», иначе веб завёл бы собственную формулу последнего
 * дня и однажды разошёлся бы с той, по которой посчитана витрина.
 */
export class CloseMonthDto {
  @IsString() userId: string;
  @Matches(/^\d{4}-\d{2}$/, { message: 'Месяц должен быть в формате ГГГГ-ММ, например 2026-07' })
  month: string;
  // Потолок тот же, что у превью (`MonthQueryDto.shifts`). Без него необратимый маршрут принимал
  // бы число смен, которое витрина отвергает: свод начислил бы ставку × нелепицу, а отменить нельзя.
  @IsOptional() @IsInt() @Min(0) @Max(366) shiftsCount?: number;
}
