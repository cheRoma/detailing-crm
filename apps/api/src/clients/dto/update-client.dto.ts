import { PartialType } from '@nestjs/mapped-types';
import { CreateClientDto } from './create-client.dto';

/**
 * Everything optional, including the phone rule — which it inherits, ON PURPOSE.
 *
 * The consequence looks like a trap and is not one. A client whose phone predates the rule (the stand
 * really carried one: «Мак» / «Че») can still be edited:
 *
 *   · omit `phone`      → the column is not touched at all, so renaming such a client just works
 *   · send `phone: ''`  → cleared to NULL. That is the repair path, and it is the honest one when
 *                         nobody remembers what the real number was
 *   · send `phone:'Че'` → 400
 *
 * The third case is the one people call a regression, and it is the whole point: a caller PATCHing
 * `{ name: '…', phone: 'Че' }` is WRITING «Че» into the phone column, and «this may not be stored» has
 * to mean the same thing on an update as it does on a create. Grandfathering the value through the
 * update path would keep the lie alive — the client card renders a `tel:` link off this field — and
 * would keep it alive in the one place somebody was already looking at the record.
 *
 * All three are pinned in `clients.e2e-spec.ts`, so «the old record is not locked» is a guarantee
 * rather than a thing we currently believe.
 */
export class UpdateClientDto extends PartialType(CreateClientDto) {}
