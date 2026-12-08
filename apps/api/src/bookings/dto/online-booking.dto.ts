import { IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/**
 * The public /zapis page's booking (spec 2026-11-24-zapis-online-booking). One service, a car class, and either
 * an exact slot (`startsAt`, INSTANT services) or a wished-for day and part of day (`day` + `part`, REQUEST services) —
 * which of the two is required is decided by the SERVICE, in `createOnline`, not here.
 */
export class OnlineBookingDto {
  @IsString() @IsNotEmpty() serviceId!: string;

  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass!: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

  @IsOptional() @IsISO8601() startsAt?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) day?: string;

  @IsOptional() @IsIn(['MORNING', 'DAY', 'EVENING']) part?: 'MORNING' | 'DAY' | 'EVENING';

  @IsString() @IsNotEmpty() @MaxLength(100) name!: string;

  /** Canonical only: the page formats it. Validating, not canonicalising here keeps `@@unique([orgId, phone])` honest. */
  @Matches(/^\+7\d{10}$/) phone!: string;

  @IsOptional() @IsString() @MaxLength(80) carName?: string;

  @IsOptional() @IsString() @MaxLength(12) plate?: string;

  @IsOptional() @IsString() @MaxLength(500) comment?: string;

  /** Honeypot: hidden on the page, a human never fills it. Non-empty ⇒ answered as success, nothing written. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
}
