import { registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * Canonical RU phone: 11 digits starting with 7. `8XXXXXXXXXX` → `7XXXXXXXXXX`, a bare 10-digit
 * number gets a `7` prefix. Returns null for anything that isn't a plausible RU number, so a
 * foreign number (or garbage) never canonicalises to a value that could collide with a real client.
 *
 * It used to live in `telegram/`, because the bot was the only thing that had to make sense of a
 * number a human typed. It is here now because that stopped being true: a client's phone arrives
 * through the order sheet, the booking sheet and `POST /clients` as well, and every one of those doors
 * has to agree on what a phone even is.
 */
export function canonicalRuPhone(raw: string | null | undefined): string | null {
  let x = (raw ?? '').replace(/\D/g, '');
  if (x.length === 11 && x[0] === '8') x = `7${x.slice(1)}`;
  if (x.length === 10) x = `7${x}`;
  return x.length === 11 && x[0] === '7' ? x : null;
}

/**
 * A phone a person could actually be called on.
 *
 * VALIDATES, AND DELIBERATELY DOES NOT REWRITE. The stored string stays exactly as it was typed, and
 * that is not laziness: `Client.phone` carries a `@@unique([orgId, phone])`, so canonicalising on write
 * would turn «+7 916 123 45 01» into «79161234501» while the same person's existing row still says
 * «+79161234501» — two rows, one human, and the constraint that was supposed to prevent precisely that
 * would wave both through. Normalising the column is a migration and a backfill, not a validator.
 * (Nothing depends on the format: Telegram already matches clients on the last ten digits.)
 *
 * An empty/absent phone stays legal — a walk-in who will not leave a number is a real client, and the
 * service nulls the blank so the unique index keeps treating them as distinct people.
 *
 * What this closes: the demo stand had a client whose name was «Мак» and whose phone was «Че». Nothing
 * anywhere objected. The new client card renders a `tel:` link off that field, so garbage in the column
 * is now a dead link an admin taps while standing next to the car.
 */
export function IsRuPhone(options?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isRuPhone',
      target: object.constructor,
      propertyName,
      options: {
        message: 'Телефон должен быть российским номером: +7XXXXXXXXXX, 8XXXXXXXXXX или 10 цифр.',
        ...options,
      },
      validator: {
        validate(value: unknown) {
          // Absent is fine; blank is fine (the service turns it into NULL). Anything present must parse.
          if (value === undefined || value === null) return true;
          if (typeof value !== 'string') return false;
          if (value.trim() === '') return true;
          return canonicalRuPhone(value) !== null;
        },
      },
    });
  };
}
