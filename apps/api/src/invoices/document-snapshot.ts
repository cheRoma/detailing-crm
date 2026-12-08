import { InternalServerErrorException } from '@nestjs/common';
import { Client, Org, Prisma } from '@prisma/client';
import { StudioRequisitesDto } from '../payroll/dto/studio-requisites.dto';
import { REQUISITES_SELECT } from '../payroll/settings.service';
import { badRequestWithCode } from '../common/coded-exception';
import { INVOICE_CODES } from './invoice-error-codes';

/**
 * The document frozen onto an invoice at DRAFT→SENT: the rule that decides whether it may be sent,
 * the writer, and the reader.
 *
 * Both ends live here on purpose. The column is `Json`, which Prisma types as `Prisma.JsonValue` — i.e.
 * as nothing at all — so SOMEBODY has to cast. A shared type alone would not have prevented that: it
 * would have left the reader to invent its own `as`, and an `as` is a claim the compiler cannot check
 * and the data need not honour. `parseDocumentSnapshot()` is where the claim gets tested against an
 * actual value, once, so no caller has to.
 *
 * It snapshots BOTH halves of the paper — who the document is between (`issuer`/`buyer`) and what is
 * being paid for (`byVehicle`) — because they are one document and must freeze in one write. The first
 * version of this module froze only the requisites, and the omission was not a small one: the amounts
 * were already frozen on `InvoiceLine.amount`, but every WORD beside them — the service names, the
 * make/model/plate — was re-read live at print time. Rename «Мойка» to «Комплексная мойка», or fix a
 * typo in a plate, and a document sitting in a buyer's accounting department quietly said something
 * different the next time it was printed. That is precisely the question `money-config-effective-dated`
 * makes us ask of anything on a legal document: «поменяют завтра — изменится ли отчёт за прошлый
 * месяц?» It did. The precedent was already in the schema — `AcceptanceAct`, the document a CLIENT
 * signs, freezes its whole priced composition at finalize; the invoice, which an accountant pays
 * against, froze half of itself.
 */

/**
 * The buyer half. No DTO to point at the way the issuer has `StudioRequisitesDto` — `CreateClientDto`
 * carries name/phone/notes too — so the select object is itself the list, and the type below is
 * derived from its keys rather than written out a second time. `satisfies` (not a type annotation)
 * keeps the literal keys available to `keyof`.
 */
export const BUYER_REQUISITES_SELECT = {
  companyLegalName: true,
  companyInn: true,
  companyKpp: true,
  companyLegalAddress: true,
} satisfies Partial<Record<keyof Client, true>>;

/** Exactly the columns `REQUISITES_SELECT` names, with the nullability the Org model gives them. */
export type InvoiceIssuerRequisites = Pick<Org, keyof StudioRequisitesDto>;
export type InvoiceBuyerRequisites = Pick<Client, keyof typeof BUYER_REQUISITES_SELECT>;

/**
 * One vehicle's row on the printed document: what car, what was done to it, how many visits, how much.
 *
 * Exactly the columns `invoices/[id]/print/page.tsx` renders — «Машина | Услуги | Кол-во | Сумма» — and
 * deliberately nothing else. Freezing a field the paper does not print would be freezing a fact nobody
 * can be contradicted about (YAGNI); leaving one out is the bug this shape exists to fix.
 *
 * `vehicleId` is the one member that is not printed, and it is here for two reasons that are the same
 * reason: it is the response's React key, and keeping it makes the frozen and the live breakdown ONE
 * shape on the wire, so the print page has no `requisitesFrom` branch to write over the work table. It
 * is also an id, not a description — it cannot be renamed out from under the document.
 *
 * `total` is a string, not a `Prisma.Decimal`, because JSON has no decimals and a float here would be
 * exactly the lie `money-and-testing-laws` names. It is lossless — `InvoiceLine.amount` is
 * `Decimal(12,2)`, so two decimal places is the whole value, not a rounding of it. It is a record of
 * what the paper SAID, not a source to compute from: the money of record stays `Invoice.total` and
 * `InvoiceLine.amount`, both `Decimal` columns, both already frozen. Nothing may sum these strings.
 */
export type InvoiceSnapshotVehicle = {
  vehicleId: string;
  make: string;
  /**
   * `null` ⇒ модель не была известна («приехал на Тойоте»). Версия снимка от этого НЕ меняется: поле
   * расширилось в сторону nullable, а выпущенные `v: 3` продолжают читаться как были — `string`
   * подходит под `string | null`. Печать зовёт `vehicleTitle()`, а не склеивает поля.
   */
  model: string | null;
  plate: string | null;
  count: number;
  services: string[];
  total: string;
};

/**
 * `v: 2` is not ceremony — but it only earns its keep because `parseDocumentSnapshot()` below reads it.
 * A discriminator nobody branches on is a note-to-self.
 *
 * It reads 2 rather than 1 because this is the second shape this column has held, and the bump is this
 * module using the discriminator for the exact purpose it was put there for. `v: 1` — requisites only —
 * is deliberately NOT tolerated below: it was never released, and zero rows carrying it exist in any
 * database (dev, test, and the stand were all checked before the change). A reader branch for data that
 * has never existed and now never can is dead code claiming a capability nobody could ever exercise —
 * and the day it silently accepted a v1 row, it would print an invoice with an empty «Работы» table.
 *
 * Both halves are editable and both will grow (ОКПО is the obvious next requisite), so invoices sent
 * today will still be in an accountant's folder when the shape has moved on. When that happens the
 * reader asks "which shape is this?" once, in one place, instead of scattering `?.` over every field
 * and quietly printing a blank line where a bank account should be.
 *
 * `v: 3` added ОГРН/ОГРНИП to the issuer — the day that prediction came true. Unlike v1, **v2 is read
 * forward rather than refused**, and the difference is whether the shape ever shipped: v2 ran on the
 * stand, so an invoice sent under it can exist in a real folder, and refusing it would stop a
 * delivered document from printing. Its missing field reads as `null`, which is precisely what it
 * meant — no ОГРН was recorded then.
 */
export type InvoiceDocumentSnapshot = {
  v: 3;
  issuer: InvoiceIssuerRequisites;
  buyer: InvoiceBuyerRequisites;
  byVehicle: InvoiceSnapshotVehicle[];
};

/**
 * What the invoice's lines say, grouped per vehicle — the ONE computation behind both the frozen copy
 * and a draft's live preview.
 *
 * One function, two callers, on purpose: `documentSnapshotForSending` freezes what this returns, and
 * `getOne` shows what this returns for a draft that has nothing frozen yet. A second, hand-rolled
 * grouping on the preview side is how the paper and the screen come to disagree about what is on the
 * invoice — the drift `parseDocumentSnapshot` exists to prevent for the requisites, in the one place it
 * would matter just as much.
 *
 * `Prisma.Decimal` throughout the sum, rendered to a string only at the end.
 */
export function byVehicleOf(
  lines: Array<{
    amount: Prisma.Decimal;
    order: {
      vehicle: { id: string; make: string; model: string | null; plate: string | null };
      items: Array<{ service: { name: string } }>;
    };
  }>,
): InvoiceSnapshotVehicle[] {
  const byVehicle = new Map<string, Omit<InvoiceSnapshotVehicle, 'total'> & { total: Prisma.Decimal }>();
  for (const line of lines) {
    const v = line.order.vehicle;
    const entry = byVehicle.get(v.id) ?? {
      vehicleId: v.id,
      make: v.make,
      model: v.model,
      plate: v.plate,
      count: 0,
      services: [],
      total: new Prisma.Decimal(0),
    };
    entry.count += 1;
    entry.total = entry.total.add(line.amount);
    for (const it of line.order.items) entry.services.push(it.service.name);
    byVehicle.set(v.id, entry);
  }
  return [...byVehicle.values()].map((e) => ({ ...e, total: e.total.toFixed(2) }));
}

/**
 * What must be filled in before a document is worth handing over. Everything else (КПП, адреса,
 * директор, к/с) is snapshotted as it stands, blanks included: an ИП has no КПП and never will.
 *
 * The labels are what Славик sees, so they are the words on his form — not the field names.
 */
const ISSUER_REQUIRED: { field: keyof InvoiceIssuerRequisites; label: string }[] = [
  { field: 'legalName', label: 'юридическое название' },
  { field: 'inn', label: 'ИНН' },
  { field: 'bankAccount', label: 'расчётный счёт' },
  { field: 'bankBik', label: 'БИК банка' },
];

const BUYER_REQUIRED: { field: keyof InvoiceBuyerRequisites; label: string }[] = [
  { field: 'companyLegalName', label: 'юридическое название' },
  { field: 'companyInn', label: 'ИНН' },
];

/**
 * What's missing before a document is worth handing over, as the same prose the 400 below composes
 * from — extracted so a caller that only wants to DESCRIBE the gap (a DRAFT preview, before Славик
 * presses «Отправить») says exactly what he would read if he pressed it now. One list, read by both
 * the refusal and the preview, is the whole point of factoring this out: a second copy of these two
 * sentences on the DRAFT preview path is exactly the kind of drift this module exists to prevent.
 *
 * `== null` is the whole completeness test, and it is enough because every requisite field runs
 * through `blankToNull` on the way in (see `common/ru-requisites.ts`): `''` and `'   '` never reach
 * the database, so "missing" means one thing here rather than three.
 *
 * `buyerName` is the CRM's name for the client — used to say WHOSE card to open, never stored in the
 * snapshot. The document names the buyer by his legal name; «Ромашка» is our shorthand, not a requisite.
 */
export function missingRequisites(
  issuer: InvoiceIssuerRequisites,
  buyer: InvoiceBuyerRequisites,
  buyerName: string,
): string[] {
  const missingIssuer = ISSUER_REQUIRED.filter((r) => issuer[r.field] == null).map((r) => r.label);
  const missingBuyer = BUYER_REQUIRED.filter((r) => buyer[r.field] == null).map((r) => r.label);

  const problems: string[] = [];
  if (missingIssuer.length > 0) {
    problems.push(`не заполнены реквизиты студии (${missingIssuer.join(', ')}) — заполни их в разделе «Настройки»`);
  }
  if (missingBuyer.length > 0) {
    problems.push(
      `не заполнены реквизиты покупателя «${buyerName}» (${missingBuyer.join(', ')}) — заполни их в карточке клиента`,
    );
  }
  return problems;
}

/**
 * Freeze the document — both sides' requisites AND the work being billed — or refuse to send.
 *
 * The refusal names every missing field AND the screen it lives on. "Requisites incomplete" would be
 * true, useless, and in the wrong language: the person who hits this is the owner trying to bill a
 * client, and the only thing he needs from us is which box to go and fill in.
 *
 * `byVehicle` has no completeness rule of its own and must not grow one: an invoice with no lines
 * cannot exist by the time it gets here (`draftFor` refuses to cut a draft over nothing), and what the
 * lines SAY is not ours to validate — «Мойка» is whatever Славик called it at the moment he sent it.
 */
export function documentSnapshotForSending(
  issuer: InvoiceIssuerRequisites,
  buyer: InvoiceBuyerRequisites,
  buyerName: string,
  byVehicle: InvoiceSnapshotVehicle[],
): InvoiceDocumentSnapshot {
  const problems = missingRequisites(issuer, buyer, buyerName);
  if (problems.length > 0) {
    throw badRequestWithCode(`Счёт нельзя выставить: ${problems.join('; ')}.`, INVOICE_CODES.REQUISITES_INCOMPLETE);
  }

  return { v: 3, issuer, buyer, byVehicle };
}

/**
 * Read a snapshot back out of the `Json` column.
 *
 * The `v` check is the whole point: an unversioned or future-versioned snapshot is NOT this type, and
 * the honest response is to say so rather than hand back an object whose bank account is `undefined`.
 * A printed invoice with a silently blank issuer is worse than one that failed to print — the blank
 * one gets sent.
 *
 * Deliberately shallow: it authenticates the shape (`v: 1`, both halves present), not every field.
 * Field-level nullability is already the writer's contract, enforced by `documentSnapshotForSending`
 * on the way in and by the DB column on the way through. Re-validating nine strings here would be
 * theatre — the realistic corruption is a version drift, not a missing `kpp`.
 *
 * Throws rather than returning null: every caller is rendering a legal document, and none of them has
 * a sensible fallback. NOTE: a caller for whom a bare DB `null` is an expected business state — an
 * invoice issued before this column existed, not corruption — must intercept that `null` itself
 * BEFORE calling this function; every branch below treats whatever reaches it as broken.
 *
 * `InternalServerErrorException`, not `BadRequestException`: status and message are independent axes,
 * and a 400 here would have been a category error borrowed for its readability. Nothing the caller sent
 * caused this — a document that shipped complete and versioned came back some other shape, which is our
 * bug, not his input. A 500 still carries this exact Russian text in `body.message` (verified: nothing
 * downstream rewrites an `HttpException`'s message the way `PrismaExceptionFilter` rewrites Prisma's),
 * so Славик reads the same sentence either way — but a 500 also alerts, pages, and shows up in an error
 * dashboard, where a 400 would have been silently filed as his mistake and never looked at again.
 */
export function parseDocumentSnapshot(json: Prisma.JsonValue): InvoiceDocumentSnapshot {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new InternalServerErrorException('Снимок счёта повреждён.');
  }
  const snapshot = json as Record<string, unknown>;
  if (snapshot.v === undefined) {
    throw new InternalServerErrorException('Снимок счёта сохранён без версии.');
  }
  // v2 — до появления ОГРН — читается вперёд (см. комментарий к типу): он ходил в проде, и отказ
  // означал бы, что уже отданный документ перестал печататься. v1 по-прежнему отвергается: он не
  // выпускался ни разу, и в нём нет состава работ.
  if (snapshot.v !== 2 && snapshot.v !== 3) {
    // `snapshot.v` is `unknown` here — a malformed snapshot could hold an object, and `String()`
    // would print `[object Object]` into the diagnostic message that lands in the error dashboard.
    throw new InternalServerErrorException(
      `Снимок счёта сохранён в неизвестном формате (версия ${JSON.stringify(snapshot.v)}).`,
    );
  }
  if (typeof snapshot.issuer !== 'object' || snapshot.issuer === null) {
    throw new InternalServerErrorException('Снимок счёта повреждён: нет реквизитов студии.');
  }
  if (typeof snapshot.buyer !== 'object' || snapshot.buyer === null) {
    throw new InternalServerErrorException('Снимок счёта повреждён: нет реквизитов покупателя.');
  }
  // Checked exactly as shallowly as the two halves above, and for the same reason: the realistic
  // corruption is a version drift, not a malformed row inside a well-formed array. But an ABSENT
  // `byVehicle` is a different animal from a missing `kpp` — it is the whole «Работы» table, and left
  // unchecked it prints as «В счёте нет ни одной машины» on a document the buyer is being asked to pay
  // for. A blank line where a bank account should be is the failure this function was written to
  // refuse; an empty table where the work should be is the same failure, costing the same money.
  if (!Array.isArray(snapshot.byVehicle)) {
    throw new InternalServerErrorException('Снимок счёта повреждён: нет состава работ.');
  }
  // Единственное место, где v2 превращается в v3: поле, которого тогда не было, читается как `null`.
  // Явный `ogrn: null` в объекте, а не `undefined` по отсутствию ключа, — потому что печать выводит
  // прочерк на `null` и пустую строку на `undefined`, а прочерк и есть правда: реквизит не записан.
  if (snapshot.v === 2) {
    const issuer = { ...(snapshot.issuer as Record<string, unknown>), ogrn: null };
    return { ...snapshot, v: 3, issuer } as unknown as InvoiceDocumentSnapshot;
  }
  return snapshot as unknown as InvoiceDocumentSnapshot;
}

/**
 * The issuer columns, under a name that says whose they are on an invoice.
 *
 * This does NOT hide the dependency — the `import` four lines from the top of this file is the
 * dependency, and invoices→payroll is real either way. It is tolerable because what travels is a
 * column list, not behaviour: `StudioRequisitesDto` and `REQUISITES_SELECT` describe the studio's legal
 * identity, which `payroll/settings.service.ts` happens to own only because `GET/PATCH /settings` is
 * where the owner types it in. The alternative — a second hand-written list of the nine names — is how
 * the form and the printed document drift apart, and that is a worse bug than an awkward import.
 * Moving them to a module both sides can share is the right fix and its own piece of work.
 */
export { REQUISITES_SELECT as ISSUER_REQUISITES_SELECT };
