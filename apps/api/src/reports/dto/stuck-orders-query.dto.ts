import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';

export class StuckOrdersQueryDto {
  // Orders open longer than this many days are flagged. Defaults to 3 in the service.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  days?: number;
}
