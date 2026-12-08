import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsRuPhone } from '../../common/phone';
import { blankToNull, IsRuInn, IsRuKpp, IsRuLegalAddress, IsRuLegalName } from '../../common/ru-requisites';

export class CreateClientDto {
  @IsOptional()
  @IsIn(['INDIVIDUAL', 'COMPANY'])
  type?: 'INDIVIDUAL' | 'COMPANY';

  @IsString()
  @IsNotEmpty()
  name: string;

  /**
   * Optional — a walk-in who will not leave a number is still a client — but if it IS given, it has to
   * be a number someone could ring. Nothing used to check: the demo stand held a client called «Мак»
   * whose phone was «Че», and the client card renders a `tel:` link off this field, so the garbage
   * became a dead link an admin taps while standing next to the car.
   */
  @IsOptional()
  @IsString()
  @IsRuPhone()
  phone?: string;

  /**
   * Buyer requisites for company invoices (feature: счета юрлицам). Nullable, filled in gradually —
   * Task 4 is the one place that refuses to move an invoice DRAFT→SENT while legal name/ИНН are
   * missing, not here. `@IsOptional()` means two things on purpose: OMITTED leaves the stored value
   * alone on an update, `null`/blank clears it — same convention as `StudioRequisitesDto` on Org.
   *
   * `companyInn` predates the other three and used to be a bare `@IsString()` with no `blankToNull` —
   * an empty string, whitespace, or free-form garbage ('абв') all wrote straight through, and would
   * have read as "filled in" to Task 4's `!= null` completeness check and been printed blank/garbage on
   * the actual document. It now gets the same treatment as its siblings: trimmed-or-null, and format-
   * checked the same way `Org.inn` already is.
   */
  @IsOptional() @Transform(blankToNull) @IsRuInn() companyInn?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuLegalName() companyLegalName?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuKpp() companyKpp?: string | null;

  @IsOptional() @Transform(blankToNull) @IsRuLegalAddress() companyLegalAddress?: string | null;

  /**
   * Free text, where blank means «nothing here»: trimmed-or-null, the same `blankToNull` as the
   * requisites above. The client card's basics form sends every field it shows, so clearing the note
   * used to leave `''` in the column instead of NULL. Normalised here rather than in the form, so the
   * rule holds for every caller of the API. Blanks already stored were backfilled by migration
   * `client_blank_text_to_null`.
   */
  @IsOptional() @Transform(blankToNull) @IsString() contactPerson?: string | null;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional() @Transform(blankToNull) @IsString() notes?: string | null;
}
