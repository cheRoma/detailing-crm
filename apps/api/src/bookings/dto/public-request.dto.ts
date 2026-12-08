import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class PublicRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  car?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  desiredServices?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  desiredAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}
