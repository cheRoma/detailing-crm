import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreatePostDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  /** Required when multi-branch is on; ignored (defaulted) when off. */
  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  @IsIn(['WASH', 'DETAILING'])
  kind?: 'WASH' | 'DETAILING';
}

export class UpdatePostDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsIn(['WASH', 'DETAILING'])
  kind?: 'WASH' | 'DETAILING';
}
