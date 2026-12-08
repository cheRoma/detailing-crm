import { registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * Named validators for the numeric-ish half of a Russian legal entity's requisites (ИНН, КПП, БИК,
 * счета). Same shape as `IsRuPhone` in `./phone.ts` and for the same reason: this is a domain rule
 * about what a Russian requisite looks like, not a one-off regex, so it gets a name and lives here
 * instead of being inlined with `@Matches` at each call site.
 *
 * Deliberately soft: digits-only and the official length, nothing more. No checksum / control-digit
 * algorithm — that would reject a legitimate but mistyped number outright, and the owner filling this
 * form in gradually (see `studio-requisites.dto.ts`) needs a validator that catches "Славик pasted the
 * wrong field" (letters, a three-digit "ИНН"), not one that second-guesses a real number. Task 4 is
 * where completeness is enforced, not here.
 *
 * Messages are Russian and read by an owner or accountant filling in a form, not a developer — the
 * project already paid for the alternative once (see the lesson on error messages needing to be
 * readable by the person standing at the car, not just present). The four validators below differ only
 * in name/length/message, so they're built off one factory instead of four copies of the same
 * `registerDecorator` call.
 */
export function isDigitsOfLength(value: unknown, lengths: number[]): boolean {
  return typeof value === 'string' && lengths.includes(value.length) && /^\d+$/.test(value);
}

function makeRuDigitsValidator(name: string, lengths: number[], defaultMessage: string) {
  return function (options?: ValidationOptions) {
    return function (object: object, propertyName: string) {
      registerDecorator({
        name,
        target: object.constructor,
        propertyName,
        options: { message: defaultMessage, ...options },
        validator: {
          validate(value: unknown) {
            if (value === undefined || value === null) return true;
            return isDigitsOfLength(value, lengths);
          },
        },
      });
    };
  };
}

export const IsRuInn = makeRuDigitsValidator(
  'isRuInn',
  [10, 12],
  'ИНН — это 10 цифр для организации или 12 цифр для ИП, без букв и пробелов.',
);

export const IsRuKpp = makeRuDigitsValidator('isRuKpp', [9], 'КПП — это 9 цифр, без букв и пробелов.');

/**
 * ОГРН — 13 цифр у организации, 15 у ИП (там он зовётся ОГРНИП). Обе длины принимает ОДИН валидатор,
 * потому что на бумаге это одна строка и одно поле формы: какую из двух длин заполнит студия, решает
 * её форма собственности, а не наша схема. Сообщение называет обе, чтобы ИП, набравший 13 цифр из
 * привычки, увидел, чем его номер отличается.
 */
export const IsRuOgrn = makeRuDigitsValidator(
  'isRuOgrn',
  [13, 15],
  'ОГРН — это 13 цифр, ОГРНИП — 15, без букв и пробелов.',
);

export const IsRuBik = makeRuDigitsValidator('isRuBik', [9], 'БИК банка — это 9 цифр, без букв и пробелов.');

/**
 * Covers both the settlement account (р/с) and the correspondent account (к/с) — same 20-digit
 * format. The two fields sit next to each other on the same form, so a call site that leaves the
 * default message unoverridden would tell Славик "Номер счёта" without saying which one he broke —
 * `studio-requisites.dto.ts` overrides this per field on purpose.
 */
export const IsRuAccountNumber = makeRuDigitsValidator(
  'isRuAccountNumber',
  [20],
  'Номер счёта — это 20 цифр, без букв и пробелов.',
);

/**
 * Free-text requisite validator: a legal name or a legal address is bounded in length but otherwise
 * unconstrained text — there is no format to check, unlike ИНН/КПП/БИК/счета above. It is ONE composite
 * validator rather than `@IsString() + @MaxLength()` stacked on the same property, because stacking
 * them means a non-string value (a number, an array, an object) fails BOTH independently: class-
 * validator's own `MaxLength` returns `false` for anything that isn't a string (see its source), so it
 * fires its own "не длиннее N символов" message right alongside `@IsString`'s — and that second line is
 * nonsense for input that was never a string to begin with. One validator, one meaningful message,
 * whichever way the value is wrong.
 *
 * Shared between `StudioRequisitesDto` (issuer) and `CreateClientDto` (buyer) — "юридическое название"
 * is a domain noun, not a per-tenant-role one, and copy-pasting the string+length pair into both files
 * is exactly how the two definitions quietly drift apart the first time either gets reworded.
 */
function makeRuTextValidator(name: string, maxLength: number, defaultMessage: string) {
  return function (options?: ValidationOptions) {
    return function (object: object, propertyName: string) {
      registerDecorator({
        name,
        target: object.constructor,
        propertyName,
        options: { message: defaultMessage, ...options },
        validator: {
          validate(value: unknown) {
            if (value === undefined || value === null) return true;
            return typeof value === 'string' && value.length <= maxLength;
          },
        },
      });
    };
  };
}

export const IsRuLegalName = makeRuTextValidator(
  'isRuLegalName',
  300,
  'Юридическое название должно быть текстом, не длиннее 300 символов.',
);

export const IsRuLegalAddress = makeRuTextValidator(
  'isRuLegalAddress',
  500,
  'Юридический адрес должен быть текстом, не длиннее 500 символов.',
);


export function blankToNull({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}
