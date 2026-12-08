import { Type } from 'class-transformer';
import { IsISO8601, IsInt, IsOptional, Max, Min } from 'class-validator';

export class CalendarQueryDto {
  // Day the window starts on, calendar date only (YYYY-MM-DD).
  @IsISO8601({ strict: false })
  date: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  days?: number;
}
