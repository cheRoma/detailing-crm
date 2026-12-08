import { IsISO8601, Matches, ValidateBy, ValidateIf } from 'class-validator';

export class MasterRateDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  effectiveFrom: string;

  @ValidateIf((_dto, value: unknown) => value !== null)
  // IsNumber({ maxDecimalPlaces }) in class-validator 0.15 throws for e.g. 1e-7.
  @ValidateBy({
    name: 'isMasterPercent',
    validator: {
      validate: (v: unknown) => typeof v === 'number' && v >= 0 && v <= 100 && Number(v.toFixed(2)) === v,
      defaultMessage: () => 'Укажите процент от 0 до 100, не больше двух знаков после запятой.',
    },
  })
  percent: number | null;
}
