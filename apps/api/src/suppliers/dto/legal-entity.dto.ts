import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateLegalEntityDto {
  @IsString() @IsNotEmpty() legalName: string;
  @IsOptional() @IsString() inn?: string;
  @IsOptional() @IsString() kpp?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() paymentTerms?: string;
}

export class UpdateLegalEntityDto {
  @IsOptional() @IsString() @IsNotEmpty() legalName?: string;
  @IsOptional() @IsString() inn?: string;
  @IsOptional() @IsString() kpp?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() paymentTerms?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
