import { IsIn, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateUserDto {
  @IsString()
  phone: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsIn(['OWNER', 'ADMIN', 'MASTER'])
  role: 'OWNER' | 'ADMIN' | 'MASTER';

  @IsOptional()
  @IsString()
  tgId?: string;
}
