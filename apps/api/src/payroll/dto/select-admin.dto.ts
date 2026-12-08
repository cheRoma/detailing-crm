import { IsNotEmpty, IsOptional, IsString, ValidateIf } from 'class-validator';

export class SelectAdminDto {
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @IsNotEmpty()
  adminId: string | null;

  @IsOptional()
  @IsString()
  expectedAdminId?: string | null;
}

export class IntakeChoiceDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  responsibleAdminId?: string | null;
}
