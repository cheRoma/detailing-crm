import { Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsNumberString, IsOptional, IsString,
  Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';

export class PriceEntryDto {
  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;
}

/**
 * WHAT AN ACT INSPECTS, AND WHETHER THE CAR NEEDS ONE TO LEAVE.
 *
 * Both flags were already read by the product — `inspectionSections` decides which zones an acceptance
 * act draws (a mat wash does not print a body diagram), `requiresDeliveryAct` gates the hand-back — and
 * NEITHER was in this DTO. `ValidationPipe({ whitelist: true })` therefore stripped them off every
 * request that tried to set them, silently.
 *
 * That is not a theory. The web e2e seed has been sending `inspectionSections: ['BODY']` since the day
 * it was written, and the row it creates has an EMPTY array: the field never arrived. The API tests
 * never caught it because they set the flags straight through Prisma, going around the DTO — so both
 * halves of the suite were quietly agreeing that a thing worked, and neither was exercising it.
 *
 * A whitelist that drops what it does not recognise is the right default. A field the product depends
 * on and the DTO has never heard of is how that default becomes a lie.
 */
export class CreateServiceDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  category?: string;

  /** На пост какого типа идёт услуга. Не в whitelist ⇒ ValidationPipe молча срежет — поэтому объявляем. */
  @IsOptional()
  @IsIn(['WASH', 'DETAILING'])
  postKind?: 'WASH' | 'DETAILING';

  @IsInt()
  @Min(5)
  durationMin: number;

  /**
   * Место услуги в списках выбора. Пусто ⇒ «не принципиально»: после пронумерованных, по алфавиту.
   * Не в whitelist ⇒ ValidationPipe молча срежет — поэтому объявляем.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PriceEntryDto)
  prices?: PriceEntryDto[];


  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  workWarrantyMonths?: number;


  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  materialWarrantyMonths?: number;

  /** Which zones the acceptance act inspects. Empty ⇒ none — a mat wash draws no body diagram. */
  @IsOptional()
  @IsArray()
  @IsIn(['BODY', 'INTERIOR'], { each: true })
  inspectionSections?: Array<'BODY' | 'INTERIOR'>;


  @IsOptional()
  @IsBoolean()
  requiresDeliveryAct?: boolean;

  // Studio's cut of each line; the rest splits among masters by share. REQUIRED — every service must
  // say how the studio is paid, and the whitelist would strip these silently if the DTO omitted them.
  @IsIn(['PCT', 'FIXED', 'MASTER_FIXED'])
  masterStudioCutKind: 'PCT' | 'FIXED' | 'MASTER_FIXED';

  // PCT = percent of the line total, FIXED = a fixed sum per line. The «≤100 only when PCT» rule can't
  // be a static decorator, so the service layer enforces it; here we only guard shape and sign.
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  masterStudioCutValue: number;

  // Mini App showcase fields — all optional, catalog-facing presentation only, no business rules attached.
  /** Long-form description shown on the service's Mini App card. */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  showcaseDescription?: string;

  /** Object storage key of the card image (uploaded separately, referenced here). */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  showcaseImageKey?: string;

  /** "From" price shown on the card; a Decimal column, so it travels as a numeric string. */
  @IsOptional()
  @IsNumberString()
  showcasePriceFrom?: string;

  /** Short caveat next to the price, e.g. "цена после осмотра". */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  showcasePriceNote?: string;

  /** Marks the service for a "popular" section in the Mini App catalog. */
  @IsOptional()
  @IsBoolean()
  showcasePopular?: boolean;

  /** What the public /zapis page does with the service: hide (OFF), book straight in (INSTANT), file a request (REQUEST). */
  @IsOptional()
  @IsIn(['OFF', 'INSTANT', 'REQUEST'])
  onlineBooking?: 'OFF' | 'INSTANT' | 'REQUEST';

  /**
   * Open-price service: no per-class matrix, the amount is typed by hand at booking/order time
   * (e.g. bodywork estimated after inspection). true ⇒ `prices` is ignored/cleared; false ⇒ `priceFrom`
   * is cleared. See spec 2026-07-24-open-price-services.
   */
  @IsOptional()
  @IsBoolean()
  openPrice?: boolean;

  /** Indicative «от N» hint shown when `openPrice` is true — not a floor. A Decimal column, so it
      travels as a numeric string, same as `showcasePriceFrom`. */
  @IsOptional()
  @IsNumberString()
  priceFrom?: string;
}

export class UpdateServiceDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  category?: string;

  /** На пост какого типа идёт услуга. Не в whitelist ⇒ ValidationPipe молча срежет — поэтому объявляем. */
  @IsOptional()
  @IsIn(['WASH', 'DETAILING'])
  postKind?: 'WASH' | 'DETAILING';

  @IsOptional()
  @IsInt()
  @Min(5)
  durationMin?: number;

  /**
   * `null` — это ЗНАЧЕНИЕ, а не «не прислали»: им номер снимают. `@IsOptional()` в class-validator
   * пропускает и `undefined`, и `null` без запуска остальных проверок — поэтому `@IsInt()` его не
   * тронет. `whitelist: true` поле не срежет, потому что оно объявлено в DTO — так `null` доезжает
   * до Prisma и обнуляет колонку.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PriceEntryDto)
  prices?: PriceEntryDto[];


  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  workWarrantyMonths?: number;


  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  materialWarrantyMonths?: number;

  /** See `CreateServiceDto` — both flags were being stripped by the whitelist before they existed here. */
  @IsOptional()
  @IsArray()
  @IsIn(['BODY', 'INTERIOR'], { each: true })
  inspectionSections?: Array<'BODY' | 'INTERIOR'>;

  @IsOptional()
  @IsBoolean()
  requiresDeliveryAct?: boolean;

  // Studio's cut of each line; the rest splits among masters by share. Optional on update — the guard
  // in the service still applies whenever a value is present. See `CreateServiceDto` for the shape.
  @IsOptional()
  @IsIn(['PCT', 'FIXED', 'MASTER_FIXED'])
  masterStudioCutKind?: 'PCT' | 'FIXED' | 'MASTER_FIXED';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  masterStudioCutValue?: number;

  // Mini App showcase fields — see `CreateServiceDto`. All independently patchable.
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  showcaseDescription?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  showcaseImageKey?: string;

  @IsOptional()
  @IsNumberString()
  showcasePriceFrom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  showcasePriceNote?: string;

  @IsOptional()
  @IsBoolean()
  showcasePopular?: boolean;

  /** What the public /zapis page does with the service: hide (OFF), book straight in (INSTANT), file a request (REQUEST). */
  @IsOptional()
  @IsIn(['OFF', 'INSTANT', 'REQUEST'])
  onlineBooking?: 'OFF' | 'INSTANT' | 'REQUEST';

  /**
   * Open-price toggle — see `CreateServiceDto`. Optional here: a PATCH that never mentions `openPrice`
   * must leave the service's current openPrice/priceFrom and price-set behaviour untouched (the service
   * layer only applies the invariant when this field is explicitly present in the payload).
   */
  @IsOptional()
  @IsBoolean()
  openPrice?: boolean;

  @IsOptional()
  @IsNumberString()
  priceFrom?: string;

  /**
   * THE VERSION THE CALLER WAS LOOKING AT. Send it, and the API refuses (409) if the service has moved
   * since — because this endpoint REPLACES the whole price set, and an edit built on a stale read does
   * not overwrite the loser's data, it ERASES it.
   *
   * The scenario is not exotic: admin A opens the sheet, admin B adds a price for the SUV class, A
   * changes the small-car price and saves. A's payload has no SUV price — A never saw one — so the SUV
   * price is deleted. A vanished price is a class of car the studio can no longer take, which is exactly
   * the failure the price screen exists to prevent.
   *
   * Optional, because the API is also driven by seeds and scripts that are the only writer by
   * construction. The SCREEN always sends it, and the screen is the only place two humans race.
   */
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}

export class NormEntryDto {
  @IsString()
  materialId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  qtyNorm: number;
}

export class SetNormsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NormEntryDto)
  norms: NormEntryDto[];
}

export class SetWashTariffDto {
  // null explicitly clears this stage; an omitted field is a malformed request.
  @ValidateIf((_dto, value: unknown) => value !== null)
  @IsString()
  @IsNotEmpty()
  serviceId: string | null;
}

export class SetWrapEligibilityDto {
  @IsBoolean()
  eligible: boolean;
}
