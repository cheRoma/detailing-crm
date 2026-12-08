import { ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';
import { PayoutCadence, SplitRule, StockMode, Weekday } from '@prisma/client';
import { StudioRequisitesDto } from './studio-requisites.dto';

// The studio's own legal requisites (ИНН, banking details, ...) are a distinct concern from the
// settings dials below — see the class comment on `StudioRequisitesDto` for why they're a separate
// class, and `settings.service.ts` for how `update()` keeps writing them to `Org` (not `OrgSettings`)
// compiler-checked rather than by convention.
/** Validate only a field the request carries: absent is skipped, `null` is validated (and fails). */
const skipUnlessSent = () => ValidateIf((_o, v) => v !== undefined);

export class UpdateSettingsDto extends StudioRequisitesDto {
  @IsOptional() @IsEnum(PayoutCadence) payoutCadence?: PayoutCadence;
  @IsOptional() @IsEnum(Weekday) payoutAnchorDay?: Weekday;
  @IsOptional() @IsEnum(SplitRule) defaultSplitRule?: SplitRule;
  @IsOptional() @IsBoolean() multiBranchEnabled?: boolean;
  /** Склад: SHELF — «есть / кончается / нет», ACCOUNTING — литры, нормы, себестоимость. */
  @IsOptional() @IsEnum(StockMode) stockMode?: StockMode;

  /**
   * How much more of everything a bigger car eats. 1.000 is the identity — the norm exactly as written.
   *
   * Bounded, and the bounds are not decoration. Zero would say «this class consumes nothing», which is
   * not a studio's decision but a stock system that has quietly stopped working — and it would look
   * exactly like the bug we are here to fix (norms on file, nothing written off, margin flattering
   * itself). The ceiling of 10 exists because anything above it is a typo, and a typo here empties a
   * shelf.
   */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10) factorPassenger?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10) factorCrossover?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10) factorSuv?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10) factorPickup?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10) factorVan?: number;

  /**
   * Studio hours a CLIENT is offered (/zapis, Mini App, bot) — see `bookings/studio-hours.ts`. Each field is
   * checked on its own here; the PAIR (open before close, 30-minute step) is checked by the service on the
   * final values, because a PATCH may send only one of them. Absent = keep; an explicit `null` is refused (400) —
   * `@IsOptional()` would let it through to the NOT NULL columns as a 500 — hence `skipUnlessSent`, not it.
   */
  @skipUnlessSent() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsEnum(Weekday, { each: true }) workDays?: Weekday[];
  @skipUnlessSent() @IsInt() @Min(0) @Max(1440) openMin?: number;
  @skipUnlessSent() @IsInt() @Min(0) @Max(1440) closeMin?: number;
}
