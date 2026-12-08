import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class PatentRunwayQueryDto {
  /**
   * Assumed year-on-year growth of cash income. Defaults to 0: at zero growth the answer is the most
   * favourable one the tenant can hope for, and if the patent still runs out, no assumption is doing
   * the work. Bounded because a runaway rate turns the projection into theatre.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-100)
  @Max(500)
  growthPct?: number;
}
