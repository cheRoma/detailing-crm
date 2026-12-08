import { IsDateString, IsOptional, IsString } from 'class-validator';

export class ListAbsencesDto {
  /** Конкретный день: кто сегодня отсутствует. Обе границы включительные. */
  @IsOptional()
  @IsDateString()
  on?: string;

  /** История одного человека — для его карточки. */
  @IsOptional()
  @IsString()
  userId?: string;
}
