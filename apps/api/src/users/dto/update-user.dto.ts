import { IsBoolean, IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;

  @IsOptional()
  @IsString()
  tgId?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /**
   * Про человека, не про права. Роль (`OWNER`/`ADMIN`/`MASTER`) решает, что можно в системе;
   * должность — как его зовут в студии. Слить их значило бы, что смена должности меняет права.
   */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  position?: string;

  /**
   * Календарные даты, а не моменты: колонка `@db.Date`. `@IsDateString` отбивает «17.05.1990» —
   * дата, записанная как попало, потом молча превращается в чужой день.
   */
  // `null` разрешён и означает «стереть»: ошибочно введённую дату нужно уметь убрать.
  // `@IsOptional()` пропускает null мимо `@IsDateString`, а сервис отличает его от «не прислали».
  @IsOptional()
  @IsDateString()
  birthDate?: string | null;

  @IsOptional()
  @IsDateString()
  hiredAt?: string | null;
}
