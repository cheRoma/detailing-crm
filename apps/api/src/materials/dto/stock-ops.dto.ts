import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Min, ValidateNested } from 'class-validator';

export class AdjustDto {
  // Signed delta (e.g. -1 for "gave one away", +2 for "found extra").
  @IsNumber({ maxDecimalPlaces: 3 })
  qtyDelta: number;

  @IsString()
  reason: string;
}

export class CorrectionDto {
  @IsString()
  correctsMoveId: string;

  // Negative delta: how much of the recorded intake never arrived.
  @IsNumber({ maxDecimalPlaces: 3 })
  qtyDelta: number;

  @IsString()
  reason: string;
}

export class InventoryCountDto {
  @IsString()
  materialId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  actualQty: number;

  /**
   * What the screen said the stock was WHEN THIS BOTTLE WAS COUNTED.
   *
   * The shelf can move while someone walks it: a master hands a car back, 2 л of paste go out the door,
   * and the figure in the phone is now history. Applying it anyway would not be a recount — it would
   * quietly ADJUST those 2 л back in and erase a real write-off, in the counter's name. So the count
   * carries its own premise, and the server refuses (409) if the premise is no longer true.
   *
   * Optional: a caller that does not send it gets the old last-writer-wins behaviour, which is fine for
   * a script and wrong for a human.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedStockQty?: number;

  /**
   * The pack the count was taken in — `null` for «counted without a pack». «1 бутылка» was converted to
   * litres with THIS size; if the item's pack changed since, those litres are a different number, so the
   * server refuses (409 PACK_CHANGED_DURING_COUNT) rather than apply them. Optional, like `expectedStockQty`.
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

  /**
   * The first count of an item that has never had a price. Without it the consumption report reads 0 ₽ for
   * everything, and the first purchase would average the new price with a stock «worth» nothing.
   * Per pack where the item has a pack, per unit otherwise. Read only when the server needs it (SHELF mode,
   * average cost 0, something counted); ignored otherwise.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  openingPackPrice?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  openingUnitPrice?: number;
}

export class InventoryDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => InventoryCountDto)
  counts: InventoryCountDto[];
}

/** `?count=` of the consumption report. A repeated parameter arrives as an array — a 400, not a crash. */
export class ConsumptionQueryDto {
  @IsOptional()
  @IsString()
  count?: string;
}
