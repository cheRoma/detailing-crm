import { IsISO8601 } from 'class-validator';

export class RangeQueryDto {
  @IsISO8601({ strict: false })
  from: string;

  @IsISO8601({ strict: false })
  to: string;
}
