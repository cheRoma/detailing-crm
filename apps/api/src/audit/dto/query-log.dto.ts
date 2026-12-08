import { IsISO8601, IsOptional, IsString } from 'class-validator';

export class QueryLogDto {
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsISO8601({ strict: false }) from?: string;
  @IsOptional() @IsISO8601({ strict: false }) to?: string;
}
