import { IsOptional, IsString } from 'class-validator';

export class ListPayoutsDto {
  @IsOptional() @IsString() userId?: string;
}
