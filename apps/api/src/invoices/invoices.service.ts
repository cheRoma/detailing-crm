import { Injectable } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePaymentDto } from '../orders/dto/create-payment.dto';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { orderTotals } from '../orders/order-math';
import { taxYearOf } from '../reports/zoned-year';
import {
  BUYER_REQUISITES_SELECT,
  ISSUER_REQUISITES_SELECT,
  InvoiceDocumentSnapshot,
  byVehicleOf,
  documentSnapshotForSending,
  missingRequisites,
  parseDocumentSnapshot,
} from './document-snapshot';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { INVOICE_CODES } from './invoice-error-codes';
import { findReplay, IdempotencyRequest, pruneExpired, recordOutcome } from '../common/idempotency';
import { ListInvoicesQueryDto } from './dto/list-invoices-query.dto';

/**
 * Everything `byVehicleOf` needs off an invoice's lines, as one `include` both readers share.
 *
 * `getOne` and `stampForSending` load the same lines for the same purpose — one to show them, one to
 * freeze them — and a second, hand-written `include` on either side is how the frozen document and the
 * draft preview come to be built from different data while looking like they were built from the same.
 *
 * Both queries are otherwise unordered, and `byVehicleOf` groups by first appearance — so without an
 * `orderBy` here the two readers (a separate query each) could legitimately come back in different
 * physical row orders, and the printed «Работы» table's row order would then be an accident of Postgres,
 * not a fact about the invoice. `order.deliveredAt` is the chronology a monthly company invoice is
 * naturally read against — the sequence cars actually came in during the period — and it is never null
 * on a line: both writers (`draftFor`, `rebuild`) only ever line up orders with `status: 'DELIVERED'`,
 * which is the same write that stamps `deliveredAt`. `order.id` breaks a tie between two deliveries in
 * the same instant, which is possible but not distinguishable any other way.
 *
 * The service names inside one row (`services: ['Мойка', 'Полировка']`) get the same treatment for the
 * same reason — `OrderItem` carries no timestamp of its own, so `service.name` is the one deterministic
 * key available, with `id` breaking a tie between two items naming the same service (a repeat visit
 * inside the period — see the «Кол-во» note on `InvoiceSnapshotVehicle`, untouched here).
 */
const LINES_FOR_BREAKDOWN = {
  include: {
    order: {
      include: {
        vehicle: true,
        items: {
          include: { service: { select: { name: true } } },
          orderBy: [{ service: { name: 'asc' } }, { id: 'asc' }] as Prisma.OrderItemOrderByWithRelationInput[],
        },
      },
    },
  },
  orderBy: [{ order: { deliveredAt: 'asc' } }, { order: { id: 'asc' } }] as Prisma.InvoiceLineOrderByWithRelationInput[],
} satisfies Prisma.InvoiceLineFindManyArgs;


const INVOICE_TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  DRAFT: ['SENT', 'CANCELLED'],
  SENT: ['PAID', 'CANCELLED'],
  PAID: [],
  CANCELLED: [],
};

/**
 * Why «Исправить» is refused, per state the invoice is actually in. Russian and in the service rather
 * than English behind `web/src/lib/messages.ts`, matching the rest of the issuing code (`stampForSending`,
 * `document-snapshot.ts`): this is a legal document and the refusal is read by Славик mid-issue. That
 * is the convention for new code here; the dictionary is a legacy adapter, not the target. `revise()`
 * still surfaces two English strings through `draftFor` — both are dictionary-covered
 * (`messages.ts`), and rewriting them would drift a shared translation for the create/cancel screens.
 *
 * Each names the move that IS open to him — a refusal that only says "no" teaches people to stop reading.
 *
 * SENT is absent because it is the state that succeeds — but ONLY the state. Being exhaustive over
 * `InvoiceStatus` (the compiler rejects a new status until it is answered for) makes this look like the
 * whole refusal space, and it is not: a part-paid invoice is still SENT, and `revise()` refuses it on
 * payments below. Status is a precondition here, not the precondition.
 */
const NOT_REVISABLE: Record<Exclude<InvoiceStatus, 'SENT'>, string> = {
  DRAFT: 'Этот счёт ещё не выставлен — правь его как черновик и пересобери.',
  PAID: 'Счёт уже оплачен — исправить его нельзя.',
  CANCELLED: 'Счёт уже отменён — выстави новый.',
};

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The ONE place `Payment.amount` gets summed, and the ONE place a balance gets derived from that sum.
   * `list()`, `getOne()` and `addPayment()` all need «how much has this invoice actually collected» —
   * three call sites are exactly how a fourth (Task 8's card, before this) ends up quietly re-deriving
   * the same number in a different language with different arithmetic, and the day it drifts from
   * `addPayment`'s own check is the day a payment lands that the balance it was checked against did not
   * actually allow. `Prisma.Decimal` throughout — never a rendered/rounded field re-parsed as money.
   */
  private paidOf(payments: Array<{ amount: Prisma.Decimal }>): Prisma.Decimal {
    return payments.reduce((sum, p) => sum.add(p.amount), new Prisma.Decimal(0));
  }

  /**
   * What is still owed. Never negative: `addPayment` refuses any payment that would push it below zero.
   * Takes the already-summed `paid`, not the raw `payments` array: every caller here has just called
   * `paidOf` for the `paid` field anyway, and a version that re-derived the sum internally would make it
   * possible for `paid` and `remaining` to be computed from two different reductions that only happen to
   * agree today.
   */
  private balanceOf(invoice: { total: Prisma.Decimal }, paid: Prisma.Decimal): Prisma.Decimal {
    return invoice.total.sub(paid);
  }


  async list(orgId: string, { clientId, status, limit, offset }: ListInvoicesQueryDto = {}) {
    const invoices = await this.prisma.invoice.findMany({
      where: { orgId, clientId: clientId || undefined, status },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit ?? 100,
      skip: offset ?? 0,
      include: { client: { select: { name: true } }, payments: { select: { amount: true } } },
    });
    return invoices.map(({ payments, documentSnapshot: _documentSnapshot, ...invoice }) => {
      // Summed once per row, not twice: `balanceOf` takes the sum rather than re-deriving it, so this
      // stays one reduction per row — 100 sums a page, not 200 — while `remaining` still comes from the
      // same `balanceOf` `getOne()` and `addPayment()` use, not an inline copy of its arithmetic.
      const paid = this.paidOf(payments);
      return { ...invoice, paid: paid.toFixed(2), remaining: this.balanceOf(invoice, paid).toFixed(2) };
    });
  }

  create(orgId: string, dto: CreateInvoiceDto) {
    // The period is read as UTC days on purpose — see the note in `invoices-issue.e2e-spec.ts` on the
    // one accepted three-hour window a year where this and the number's tenant-year disagree.
    const periodStart = new Date(`${dto.periodStart.slice(0, 10)}T00:00:00.000Z`);
    const periodEnd = new Date(`${dto.periodEnd.slice(0, 10)}T23:59:59.999Z`);
    return this.draftFor(this.prisma, orgId, dto.clientId, periodStart, periodEnd);
  }

  /**
   * Cut a DRAFT over a client's un-billed delivered work in a period. Takes a `tx` because `revise()`
   * has to run it in the same transaction as the cancellation it follows — a correction is one move.
   *
   * Called with `this.prisma` from `create()`, which leaves that path exactly as it has always been:
   * NOT serialized against a concurrent `create()`. The order read below and the line write at the end
   * are a read-then-write with no lock across them, so two simultaneous `POST /invoices` for one client
   * and period both see the same un-billed orders and both try to bill them. What stops the double bill
   * is not this method — it is `invoice_lines_one_active_per_order`, the partial unique index, which
   * fails the loser's insert. The cost is that the loser gets there as a raw P2002 rendered by
   * `PrismaExceptionFilter` (rendered as raw English, «Duplicate value for …» — neither in the
   * dictionary nor human). That is a pre-existing gap in `create()`, deliberately left alone here: the
   * guard holds and the money is safe.
   */
  private async draftFor(
    tx: Prisma.TransactionClient,
    orgId: string,
    clientId: string,
    periodStart: Date,
    periodEnd: Date,
  ) {
    const client = await tx.client.findFirst({ where: { id: clientId, orgId } });
    if (!client) throw notFoundWithCode('Client not found', INVOICE_CODES.CLIENT_NOT_FOUND);
    if (client.type !== 'COMPANY') throw badRequestWithCode(
      'Invoices are only for company clients',
      INVOICE_CODES.CLIENT_NOT_COMPANY,
    );

    const orders = await tx.order.findMany({
      where: {
        orgId,
        clientId,
        settlement: 'COMPANY_ACCOUNT',
        status: 'DELIVERED',
        deliveredAt: { gte: periodStart, lte: periodEnd },
        // Not on a LIVE invoice. A cancelled invoice's lines go inactive, so its orders are billable
        // again — that is exactly the "перевыставить" flow.
        invoiceLines: { none: { active: true } },
      },
      include: { items: true },
    });
    if (orders.length === 0) throw badRequestWithCode(
      'No un-billed delivered orders in this period',
      INVOICE_CODES.NO_UNBILLED_ORDERS,
    );

    const lines = orders.map((o) => ({ orderId: o.id, amount: orderTotals(o.items, o.discountAmount).total }));
    const total = lines.reduce((s, l) => s.add(l.amount), new Prisma.Decimal(0));

    return tx.invoice.create({
      data: {
        orgId,
        clientId,
        periodStart,
        periodEnd,
        total,
        lines: { create: lines.map((l) => ({ orderId: l.orderId, amount: l.amount })) },
      },
      include: { lines: true },
    });
  }

  /**
   * Invoice detail plus a per-vehicle breakdown (count, services, summed amount) and a print payload.
   *
   * `documentSnapshot` itself is dropped from THIS response, on purpose: it is a raw, unparsed `Json`
   * column, and leaving it on the wire next to `print.requisites`/`byVehicle` is an invitation for
   * whoever writes the print page (Task 9) to reach for `invoice.documentSnapshot?.issuer?.legalName
   * ?? ''` instead — the exact `?.`-scattering `document-snapshot.ts` exists to stop server-side, now
   * reintroduced on the client. `print.requisites` and `byVehicle` are the one path that has already
   * been through `parseDocumentSnapshot()`; on `getOne`'s response there must not be a second, unparsed
   * one beside them. (`PATCH /invoices/:id/status` is a different response and still returns the raw
   * snapshot deliberately — that endpoint IS the stamping moment; see `invoices-issue.e2e-spec.ts`.)
   *
   * The snapshot is parsed HERE, once, and handed to `printRequisites` — rather than parsed there and
   * again for the breakdown. Two parses of one column is two chances to disagree about whether the
   * document is readable, and this method would then have to decide which answer wins.
   */
  async getOne(orgId: string, id: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, orgId },
      include: {
        // The CRM's name for the client, not the buyer's legal name (`print.requisites.buyer` excludes
        // it on purpose — see `printRequisites`). The card (Task 8) needs both: this one for its
        // heading and the «Счета компании» link back, the legal one only inside the print payload.
        client: { select: { name: true } },
        lines: LINES_FOR_BREAKDOWN,
        payments: true,
      },
    });
    if (!invoice) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);

    // A bare NULL is an expected business state here (a draft, or the legacy/cancelled-draft gap
    // `printRequisites` names), NOT corruption — so it is intercepted before `parseDocumentSnapshot`,
    // exactly as that function's own doc comment requires of every caller.
    const snapshot = invoice.documentSnapshot === null ? null : parseDocumentSnapshot(invoice.documentSnapshot);
    // The frozen breakdown once there is one; the live one for a draft (nothing frozen yet) and for the
    // snapshot-less gap (nothing to read). The two branches are one expression on purpose: `byVehicleOf`
    // is the same computation that PRODUCED the frozen copy at send, so the preview and the paper cannot
    // be built by different arithmetic. A draft never has a snapshot — `stampForSending` is the only
    // writer and DRAFT→SENT its only route — so `?? live` is the draft's branch, not a fallback.
    const byVehicle = snapshot?.byVehicle ?? byVehicleOf(invoice.lines);
    const print = await this.printRequisites(invoice, snapshot);
    const { documentSnapshot: _documentSnapshot, ...rest } = invoice;
    // Same `paidOf`/`balanceOf` `list()` uses — the card and the ledger read one balance, not two.
    const paid = this.paidOf(invoice.payments);
    return {
      ...rest,
      paid: paid.toFixed(2),
      remaining: this.balanceOf(invoice, paid).toFixed(2),
      byVehicle,
      print,
    };
  }

  /**
   * The requisites `GET /invoices/:id` hands to the print page (Task 9). `requisitesFrom` says WHERE
   * they came from — a fact that lives nowhere else on the wire, unlike "is this a draft" (`status`
   * already says that, and Task 8/9 branch on `status` regardless for buttons and the "Счёт № …" line).
   *
   * Three origins, not two:
   * Takes the snapshot already parsed by `getOne` (its only caller) rather than the raw column: the
   * parse is a decision about whether this document is readable at all, and it is made once, by the
   * method that also needs the answer for `byVehicle`.
   *
   * - `'snapshot'` — SENT, PAID, or a CANCELLED invoice that reached SENT before being withdrawn: the
   *   frozen `documentSnapshot`. CANCELLED reads it too when it has one, because
   *   `cancelInTx` keeps a cancelled invoice's lines and number on purpose: it is a document a buyer
   *   may already have on file, and printing it ("what did we actually send him") has to show what
   *   was sent, not what the org's settings say today.
   * - `'live'` — DRAFT: never sent, nothing yet to freeze, so the preview reads current Org/Client
   *   requisites and can move under Славик as he edits settings or the client's card, right up to the
   *   moment he presses «Отправить». `canSend`/`missing` ride along here — the same
   *   `missingRequisites()` list `documentSnapshotForSending` would throw over, so a DRAFT preview
   *   (Task 8, warning before the button) never grows its own copy of which fields are required.
   * - `'unavailable'` — a non-draft invoice with NO snapshot, and this branch covers TWO distinct
   *   facts that must not share one `reason`:
   *     · a CANCELLED invoice withdrawn straight from DRAFT (`issuedAt` was never stamped —
   *       `stampForSending` is the only writer of both). No document was ever issued, so there is
   *       nothing lost — only a withdrawn working copy. Saying "выставлен" here would be a straight
   *       lie: it would tell Славик a legal document existed and its data is gone, when in fact he
   *       cancelled a draft he never sent. This is NOT a corner case — it is `INVOICE_TRANSITIONS`'
   *       own `DRAFT -> CANCELLED` route, exercised by this suite's own `cancelled` fixture.
   *     · a genuinely SENT (`issuedAt` stamped) invoice with no snapshot on record — the legacy gap:
   *       code from before `documentSnapshot` existed, or the narrow in-place-deploy window where
   *       `migrate deploy` has added the column but the old binary is still serving `changeStatus`.
   *   Neither corrupts `parseDocumentSnapshot()` is asked to touch (a bare NULL never reaches it),
   *   but the two need different words, and `issuedAt` is the one field on the row that tells them
   *   apart — it is the SAME stamp `stampForSending` sets atomically with the snapshot, so "has an
   *   `issuedAt`" and "was actually sent" are one fact, not two that could drift.
   */
  private async printRequisites(
    invoice: { orgId: string; status: InvoiceStatus; clientId: string; issuedAt: Date | null },
    snapshot: InvoiceDocumentSnapshot | null,
  ) {
    if (invoice.status === 'DRAFT') {
      const [org, client] = await Promise.all([
        this.prisma.org.findUniqueOrThrow({ where: { id: invoice.orgId }, select: ISSUER_REQUISITES_SELECT }),
        this.prisma.client.findUniqueOrThrow({
          where: { id: invoice.clientId },
          select: { ...BUYER_REQUISITES_SELECT, name: true },
        }),
      ]);
      const { name, ...buyer } = client;
      const missing = missingRequisites(org, buyer, name);
      return {
        requisitesFrom: 'live' as const,
        requisites: { issuer: org, buyer },
        canSend: missing.length === 0,
        missing,
      };
    }
    if (snapshot === null) {
      return {
        requisitesFrom: 'unavailable' as const,
        requisites: null,
        reason:
          invoice.issuedAt === null
            ? 'Черновик был отменён, не выставлялся — реквизиты никогда не сохранялись, печатать нечего.'
            : 'Счёт выставлен без сохранённых реквизитов — печать недоступна.',
      };
    }
    return { requisitesFrom: 'snapshot' as const, requisites: { issuer: snapshot.issuer, buyer: snapshot.buyer } };
  }

  /**
   * Re-price a DRAFT from its orders' current totals. Needed because work can be appended to an
   * order after the draft was cut ("в процессе добавилась химчистка"), and the draft's line amounts
   * are a snapshot taken at creation.
   */
  async rebuild(orgId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      // Lock first, then check status. Checking before the transaction let a concurrent
      // changeStatus(DRAFT -> SENT) slip in and have us rewrite a document the client had already seen.
      const locked = await tx.$queryRaw<Array<{ status: InvoiceStatus }>>`
        SELECT status FROM invoices WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
      if (locked[0].status !== 'DRAFT') {
        throw badRequestWithCode(
          'Only a draft can be rebuilt — cancel the invoice and issue a new one',
          INVOICE_CODES.ONLY_DRAFT_REBUILDABLE,
        );
      }

      const invoice = await tx.invoice.findFirstOrThrow({ where: { id, orgId }, include: { lines: true } });

      // Re-price the lines we already have…
      const existingIds = invoice.lines.map((l) => l.orderId);
      const existing = await tx.order.findMany({ where: { id: { in: existingIds }, orgId }, include: { items: true } });
      const totalByOrder = new Map(existing.map((o) => [o.id, orderTotals(o.items, o.discountAmount).total]));

      let total = new Prisma.Decimal(0);
      for (const line of invoice.lines) {
        const amount = totalByOrder.get(line.orderId);
        if (!amount) throw notFoundWithCode(`Order ${line.orderId} not found`, INVOICE_CODES.ORDER_NOT_FOUND);
        await tx.invoiceLine.update({ where: { id: line.id }, data: { amount } });
        total = total.add(amount);
      }

      // …and pick up work delivered since the draft was cut. This is what "дополнить этот счёт" means:
      // the company kept bringing cars in during the period, and the draft should catch up.
      const fresh = await tx.order.findMany({
        where: {
          orgId,
          clientId: invoice.clientId,
          settlement: 'COMPANY_ACCOUNT',
          status: 'DELIVERED',
          deliveredAt: { gte: invoice.periodStart, lte: invoice.periodEnd },
          invoiceLines: { none: { active: true } },
        },
        include: { items: true },
      });
      for (const order of fresh) {
        const amount = orderTotals(order.items, order.discountAmount).total;
        await tx.invoiceLine.create({ data: { invoiceId: id, orderId: order.id, amount } });
        total = total.add(amount);
      }

      return tx.invoice.update({ where: { id }, data: { total }, include: { lines: true } });
    });
  }

  /**
   * Withdraw an unpaid invoice. Its lines go inactive, which frees the orders for a new invoice —
   * the partial unique index guarantees only one live line per order, so nothing is billed twice.
   * An invoice that has taken money cannot be cancelled: that is a refund, not a withdrawal.
   */
  async cancel(orgId: string, id: string) {
    return this.prisma.$transaction((tx) => this.cancelInTx(tx, orgId, id));
  }

  /** `cancel()` minus its transaction, so `revise()` can cancel and reissue as one indivisible move. */
  private async cancelInTx(tx: Prisma.TransactionClient, orgId: string, id: string) {
    // The same row lock addPayment takes. Reading the payment count outside it let money land
    // between the check and the cancellation, stranding it on a withdrawn document while its orders
    // were freed for a second invoice — the company would pay twice for one job.
    const locked = await tx.$queryRaw<Array<{ status: InvoiceStatus }>>`
      SELECT status FROM invoices WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
    if (locked.length === 0) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
    const status = locked[0].status;
    if (!INVOICE_TRANSITIONS[status].includes('CANCELLED')) {
      throw badRequestWithCode(
        `A ${status.toLowerCase()} invoice cannot be cancelled`,
        INVOICE_CODES.CANNOT_CANCEL_STATUS,
      );
    }
    const payments = await tx.payment.count({ where: { invoiceId: id } });
    if (payments > 0) throw badRequestWithCode(
      'Invoice has payments — refund them before cancelling',
      INVOICE_CODES.HAS_PAYMENTS,
    );

    // Keep the lines: the cancelled document must still show what it billed. Just deactivate them,
    // which releases the orders through the partial unique index.
    await tx.invoiceLine.updateMany({ where: { invoiceId: id }, data: { active: false } });
    return tx.invoice.update({ where: { id }, data: { status: 'CANCELLED' }, include: { lines: true } });
  }


  async revise(orgId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      // Row lock first, then decide — the same order as cancel/rebuild/sendOrMove, and for the same
      // reason: a status read outside the lock is a status that can change under the decision it made.
      // `cancelInTx` re-reads it under this same lock, which is free and keeps that method honest
      // standalone.
      const locked = await tx.$queryRaw<
        Array<{ status: InvoiceStatus; clientId: string; periodStart: Date; periodEnd: Date }>
      >`
        SELECT status, client_id AS "clientId", period_start AS "periodStart", period_end AS "periodEnd"
        FROM invoices WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
      const { status, clientId, periodStart, periodEnd } = locked[0];
      if (status !== 'SENT') throw badRequestWithCode(NOT_REVISABLE[status], INVOICE_CODES.NOT_REVISABLE);

      // SENT is not enough: `addPayment` only flips to PAID once the balance reaches zero, so a
      // PART-PAID invoice is still SENT — and for company clients that is the normal week, not an edge
      // («они не всегда сразу оплачивают»). Left to `cancelInTx`, it would be refused in cancel's own
      // words — Славик pressed «Исправить» and would be told to refund before CANCELLING, a move he
      // never asked for. This method owns its whole precondition; delegating half of it leaks our
      // internal vocabulary at him. Read under the row lock addPayment takes, so money cannot land
      // between this count and the cancellation below.
      const payments = await tx.payment.count({ where: { invoiceId: id } });
      if (payments > 0) {
        throw badRequestWithCode(
          'По этому счёту уже прошла оплата — сначала верни её, потом исправляй.',
          INVOICE_CODES.REVISE_HAS_PAYMENTS,
        );
      }

      await this.cancelInTx(tx, orgId, id);
      // The period comes off the document being corrected, not off today's calendar: a January
      // correction of a December invoice is still a December invoice. The freed orders are picked back
      // up by `draftFor`'s own `invoiceLines: { none: { active: true } }` — the cancel above made them
      // billable again — along with anything delivered since the invoice went out.
      return this.draftFor(tx, orgId, clientId, periodStart, periodEnd);
    });
  }

  /**
   * The unique index on (orgId, number) is reachable in exactly one way: the advisory lock in
   * `stampForSending()` failed to do its job. That is not supposed to happen — but the entire argument
   * for having the index is that the lock is an application-level promise one refactor away from being
   * broken, and a guard you believe can never fire still owes the person in front of it a sentence he
   * can read. Unhandled, this surfaces through `PrismaExceptionFilter` as «Duplicate value for org_id,
   * number»: English, naming database columns, at the exact moment Славик is issuing a legal document.
   *
   * 409 is the right status and the retry is honest — the number was taken by a document that now
   * exists, so sending again picks up the next one and succeeds. Same shape as `payout.service.ts`.
   */
  async changeStatus(orgId: string, id: string, next: InvoiceStatus) {
    try {
      return await this.sendOrMove(orgId, id, next);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflictWithCode('Не удалось присвоить номер счёта, попробуй ещё раз.', INVOICE_CODES.NUMBER_CONFLICT);
      }
      throw e;
    }
  }

  private async sendOrMove(orgId: string, id: string, next: InvoiceStatus) {
    return this.prisma.$transaction(async (tx) => {
      // Serialize with rebuild() and cancel(): all three decide on the status they read, so all three
      // must read it under the same row lock or a terminal state can be walked back.
      const locked = await tx.$queryRaw<Array<{ status: InvoiceStatus; clientId: string; total: Prisma.Decimal }>>`
        SELECT status, client_id AS "clientId", total FROM invoices WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
      const current = locked[0].status;
      if (!INVOICE_TRANSITIONS[current].includes(next)) {
        throw badRequestWithCode(
          `Illegal invoice status transition ${current} -> ${next}`,
          INVOICE_CODES.ILLEGAL_STATUS_TRANSITION,
        );
      }
      const stamp = next === 'SENT' ? await this.stampForSending(tx, orgId, id, locked[0].clientId) : {};
      if (next === 'PAID') {
        const payments = await tx.payment.findMany({ where: { orgId, invoiceId: id }, select: { amount: true } });
        if (!this.balanceOf(locked[0], this.paidOf(payments)).isZero()) {
          throw badRequestWithCode('По счёту остался долг. Сначала внесите оплату.', INVOICE_CODES.BALANCE_DUE);
        }
      }
      return tx.invoice.update({ where: { id }, data: { status: next, ...stamp } });
    });
  }

  /**
   * The DRAFT→SENT stamp: a number, the moment, and the document itself — both sides' requisites AND
   * the work being billed — frozen. Only reachable via DRAFT→SENT — `INVOICE_TRANSITIONS` admits no
   * other route to SENT — and it runs inside the caller's transaction, under the invoice's row lock, so
   * a draft either becomes a numbered document or stays a draft. Nothing half-stamped, and a refusal
   * below burns no number.
   *
   * The lines are read HERE, inside that lock, rather than passed in by `sendOrMove`: `rebuild()` takes
   * the same lock to re-price and to append work delivered since the draft was cut, so a read outside
   * it could freeze a composition the invoice no longer has. What is frozen is what the row says at the
   * instant it stops being a draft.
   *
   * Why an advisory lock rather than a `RETURNING`-style counter: the number has to be dense
   * («2026/001, 002, 003» with no gaps — an accountant asks about the missing one), so it cannot be a
   * sequence, which loses a value to every rolled-back transaction. Dense means reading the current
   * maximum, and reading a maximum you intend to write past is a race under READ COMMITTED: two sends
   * read 002 and both write 003. Same shape as booking-slot and payout, so the same instrument
   * (`pg_advisory_xact_lock`), keyed per org+year — two studios, or the same studio either side of New
   * Year, never wait on each other. It releases with the transaction, including a rolled-back one.
   *
   * The unique index behind it is not redundant: the lock is an application-level promise, and it is
   * the promise that is one refactor away from being broken. Two invoices sharing a number is not a
   * bug that shows up in a test run — it shows up in an accountant's reconciliation, months later.
   *
   * The three-digit padding is cosmetic, not a ceiling: «2026/1000» follows «2026/999» correctly,
   * because the sequence is read back through a CAST rather than by string order. What it is NOT is
   * lexicographically sortable past 999 ('2026/1000' < '2026/999'), so any list or export must order by
   * `issuedAt`, never by `number`. Nothing bills a thousand invoices a year here, which is precisely
   * why this would be found late if it were ever found at all.
   */
  private async stampForSending(tx: Prisma.TransactionClient, orgId: string, id: string, clientId: string) {
    const [org, client, lines] = await Promise.all([
      tx.org.findUniqueOrThrow({ where: { id: orgId }, select: { ...ISSUER_REQUISITES_SELECT, timezone: true } }),
      tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { ...BUYER_REQUISITES_SELECT, name: true } }),
      tx.invoiceLine.findMany({ where: { invoiceId: id }, ...LINES_FOR_BREAKDOWN }),
    ]);
    const { timezone, ...issuer } = org;
    const { name, ...buyer } = client;

    // Refuse BEFORE taking the number: an invoice that cannot be sent must not spend one.
    // `byVehicleOf` is the same call `getOne` makes for a draft's preview — what Славик saw on screen
    // is, by construction, what gets frozen onto the paper.
    const snapshot = documentSnapshotForSending(issuer, buyer, name, byVehicleOf(lines));

    // One instant for both the timestamp and the year it is counted under. Read `now` twice and a send
    // at midnight on 31 December can be stamped «2026/001» while dated 2025.
    const now = new Date();
    // The tenant's calendar year, not UTC's — the same rule the tax year already follows (see
    // `zoned-year.ts`). A send at 00:30 Moscow on 1 January is still 31 December in UTC: numbering it
    // «2025/044» would put last year's number on a document dated this year, and restart 2026 at 002.
    const year = taxYearOf(now, timezone);

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:number:${orgId}:${year}`}))`;

    // Cancelled invoices keep their numbers and are counted here on purpose: a number handed to a buyer
    // is spent. Reissuing it would put two different documents into his folder under one identifier.
    const [{ last }] = await tx.$queryRaw<[{ last: number }]>`
      SELECT COALESCE(MAX(CAST(split_part(number, '/', 2) AS INTEGER)), 0)::int AS last
      FROM invoices WHERE org_id = ${orgId} AND number LIKE ${`${year}/%`}`;
    const number = `${year}/${String(last + 1).padStart(3, '0')}`;

    return { number, issuedAt: now, documentSnapshot: snapshot };
  }

  async addPayment(orgId: string, id: string, dto: CreatePaymentDto, idem?: IdempotencyRequest) {
    const replay = idem && await findReplay(this.prisma, idem);
    if (replay) return replay.result;
    const result = await this.prisma.$transaction(async (tx) => {
      // Lock the invoice row so concurrent payments cannot jointly exceed the total.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM invoices WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
      const concurrentReplay = idem && await findReplay(tx, idem);
      if (concurrentReplay) return concurrentReplay.result;
      const invoice = await tx.invoice.findFirst({ where: { id, orgId }, include: { payments: true } });
      if (!invoice) throw notFoundWithCode('Not Found', INVOICE_CODES.NOT_FOUND);
      // A withdrawn document takes no money. Read under the same lock cancel() takes, so the two
      // cannot interleave into "cancel saw no payments, payment landed anyway".
      if (invoice.status === 'CANCELLED') throw badRequestWithCode('Invoice is cancelled', INVOICE_CODES.CANCELLED);
      // A draft is not a document yet — it has no number, and DRAFT is not on `INVOICE_TRANSITIONS`'
      // route to PAID (only `SENT` is). Paying one anyway would put a paid invoice with no number in
      // front of an accountant, and it would do it PAST the requisites gate `stampForSending` exists to
      // enforce — a paid-but-unsent invoice has no frozen `documentSnapshot` for Task 9 to print. The
      // open move is named, not just refused: send it, then pay it.
      if (invoice.status === 'DRAFT') {
        throw badRequestWithCode(
          'Этот счёт ещё не выставлен — сначала отправь его клиенту, потом принимай оплату.',
          INVOICE_CODES.NOT_ISSUED,
        );
      }
      const amount = new Prisma.Decimal(dto.amount);
      const remaining = this.balanceOf(invoice, this.paidOf(invoice.payments));
      if (amount.gt(remaining)) throw badRequestWithCode(
        'Payment exceeds remaining balance',
        INVOICE_CODES.PAYMENT_EXCEEDS_BALANCE,
      );
      await tx.payment.create({ data: { orgId, invoiceId: id, amount, method: dto.method } });
      const newRemaining = remaining.sub(amount);
      const status = newRemaining.isZero() ? 'PAID' : invoice.status;
      if (status !== invoice.status) await tx.invoice.update({ where: { id }, data: { status } });
      const outcome = { remaining: newRemaining.toFixed(2), status };
      if (idem) await recordOutcome(tx, idem, outcome);
      return outcome;
    });
    if (idem) await pruneExpired(this.prisma, orgId);
    return result;
  }
}
