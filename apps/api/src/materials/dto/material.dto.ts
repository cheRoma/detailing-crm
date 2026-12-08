import { IsBoolean, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { ShelfState } from '@prisma/client';
import { blankToNull } from '../../common/ru-requisites';

export class CreateMaterialDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  /**
   * The CONSUMPTION unit: «л», «мл», «шт». Stock and write-offs are counted in this.
   * Optional since the shelf mode — «шт» when not given.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  unit?: string;

  /** How many consumption units sit in one pack (1 l bottle ⇒ 1; a 250 ml one ⇒ 0.25). */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  packSize?: number;

  /** What to call that pack out loud: «бутылка», «канистра». */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  packUnit?: string;

  /** The code on the bottle. It recognises the thing; it cannot describe it — see the schema. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  barcode?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  minQty?: number;

  @IsOptional()
  @IsString()
  defaultSupplierId?: string;

  /** Where it lives: «3», «верхняя». Blank means no shelf, stored as NULL. */
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(40)
  shelf?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(200)
  shelfNote?: string | null;

  @IsOptional()
  @IsEnum(ShelfState)
  shelfState?: ShelfState;
}

export class UpdateMaterialDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  unit?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  packSize?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  packUnit?: string;

  /** Attach a code to a material that was created before anyone thought to scan it. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  barcode?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  minQty?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsString()
  defaultSupplierId?: string;

  /** Where it lives: «3», «верхняя». Blank means no shelf, stored as NULL. */
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(40)
  shelf?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(200)
  shelfNote?: string | null;

  @IsOptional()
  @IsEnum(ShelfState)
  shelfState?: ShelfState;
}

/**
 * An intake speaks TWO languages, and the caller picks one:
 *
 *   `qty` + `unitPrice`      — consumption units, the original contract (25 л по 240 ₽/л).
 *   `packs` + `packPrice`    — what the human actually knows (5 бутылок по 1 200 ₽).
 *
 * The pack form converts on the SERVER, in Decimal, because the alternative is a browser dividing money
 * — «1 000 ₽ за 0,75 л» is 1333.333… ₽/л, and a front-end that rounds that before sending has already
 * bent the moving average and the supplier's debt. The screen must not be where the money is decided.
 */
export class IntakeDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  qty?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitPrice?: number;

  /** How many packs arrived. Requires the material to declare a `packSize`. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  packs?: number;

  /** Price of ONE pack, as it is written on the invoice. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  packPrice?: number;

  @IsOptional()
  @IsString()
  note?: string;

  /**
   * Who billed it. Omitted — the material's default supplier (as before); `null` — explicitly nobody: the
   * person chose «Без поставщика», and the debt must not land on a default he did not pick.
   */
  @IsOptional()
  @IsString()
  supplierId?: string | null;

  @IsOptional()
  @IsString()
  legalEntityId?: string;

  /**
   * The pack the person saw when the sheet opened — `null` for «no pack». «2 бутылки» means litres only
   * through THIS size; if the item's pack changed since, the server refuses (409 PACK_CHANGED) instead of
   * booking a different number of litres. Optional: the accounting screen does not send it.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  packSize?: number | null;

  /**
   * The unit the person saw («л», «мл»). «500» means litres or millilitres only through it; if the unit
   * changed since (allowed while the item has no stock recorded), the server refuses — the same 409 as a
   * changed pack, its message names the unit. Optional, like `packSize`.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  unit?: string;
}
