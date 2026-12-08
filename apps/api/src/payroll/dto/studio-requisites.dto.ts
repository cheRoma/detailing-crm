import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import {
  blankToNull,
  IsRuAccountNumber,
  IsRuBik,
  IsRuInn,
  IsRuKpp,
  IsRuOgrn,
  IsRuLegalAddress,
  IsRuLegalName,
} from '../../common/ru-requisites';

/**
 * Studio-as-issuer requisites. Split into its own class — not just inlined onto
 * `UpdateSettingsDto` — for one reason: `settings.service.ts` needs a single type it can point a
 * `Record<keyof StudioRequisitesDto, true>` at, so that adding a field here and forgetting to wire it
 * into the org/settings split in `update()` is a compile error (`TS2741`), not a field that silently
 * rides along in `orgSettings.upsert(...)` and 500s at runtime because that table has no such column.
 * See the comment on `REQUISITES_SELECT` in `settings.service.ts`.
 *
 * All nine fields are `string | null` — not `string | undefined` — because `@IsOptional()` here means
 * two different senses of "optional" on purpose: the field can be OMITTED from a PATCH (leave the
 * stored value alone) or sent as `null` (clear it). Both are legal; only the first is a no-op. Same
 * convention as `masterId`/`postId` on `UpdateBookingDto`.
 *
 * All nullable — the owner fills these in gradually, and Task 4 is the one place that refuses to move
 * an invoice DRAFT→SENT while any are missing, not here.
 */
export class StudioRequisitesDto {
  @IsOptional() @Transform(blankToNull) @IsRuLegalName() legalName?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuInn() inn?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuKpp() kpp?: string | null;

  // ОГРН/ОГРНИП. Бухгалтерия контрагента спрашивает его на счёте, хотя закон и не требует; у ИП это
  // ОГРНИП из 15 цифр — та же строка, другая длина (см. `IsRuOgrn`).
  @IsOptional() @Transform(blankToNull) @IsRuOgrn() ogrn?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuLegalAddress() legalAddress?: string | null;

  @IsOptional() @Transform(blankToNull)
  @IsString({ message: 'Название банка должно быть текстом.' })
  @MaxLength(300, { message: 'Название банка — не длиннее 300 символов.' })
  bankName?: string | null;

  // Overrides IsRuAccountNumber's generic default message — it sits on the same form as
  // bankCorrAccount below, and «Номер счёта» alone wouldn't tell Славик which of the two he broke.
  @IsOptional() @Transform(blankToNull)
  @IsRuAccountNumber({ message: 'Расчётный счёт — это 20 цифр, без букв и пробелов.' })
  bankAccount?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuBik() bankBik?: string | null;

  @IsOptional() @Transform(blankToNull)
  @IsRuAccountNumber({ message: 'Корреспондентский счёт — это 20 цифр, без букв и пробелов.' })
  bankCorrAccount?: string | null;

  @IsOptional() @Transform(blankToNull)
  @IsString({ message: 'Имя директора должно быть текстом.' })
  @MaxLength(200, { message: 'Имя директора — не длиннее 200 символов.' })
  directorName?: string | null;
}
