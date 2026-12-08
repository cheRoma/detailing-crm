import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const KINDS = ['VACATION', 'SICK', 'TRUANCY', 'OTHER', 'DAY_OFF'] as const;

export class CreateAbsenceDto {
  @IsString()
  userId!: string;

  @IsIn(KINDS as unknown as string[])
  kind!: (typeof KINDS)[number];

  /** Календарные дни, ВКЛЮЧИТЕЛЬНО с обеих сторон: отпуск «с 10 по 20» кончается 20-го вечером. */
  @IsDateString()
  startsOn!: string;

  @IsDateString()
  endsOn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
