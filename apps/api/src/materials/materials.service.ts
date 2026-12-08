import { Inject, Optional, Injectable, Logger } from '@nestjs/common';
import { Prisma, ShelfState, StockMode } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StudioNotifications } from '../common/studio-notifications';
import { CreateMaterialDto, IntakeDto, UpdateMaterialDto } from './dto/material.dto';
import { crossedBelow, type LowStockItem } from './low-stock';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { MATERIAL_CODES } from './material-error-codes';
import { shelfAlertText, shelfStateForStock, shelfTransition, stockModeOf } from './shelf';

/** A material row as the stock-take locks and reads it. */
type CountedRow = {
  stock_qty: unknown;
  avg_cost: unknown;
  min_qty: unknown;
  pack_size: Prisma.Decimal | null;
  name: string;
  unit: string;
  shelf: string | null;
  active: boolean;
};

@Injectable()
export class MaterialsService {
  private readonly logger = new Logger(MaterialsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() @Inject(StudioNotifications) private readonly notifications: StudioNotifications | undefined,
  ) {}

  /**
   * Moving weighted average after an intake.
   * avg' = (stockQty * avgCost + qty * price) / (stockQty + qty), rounded to 2 dp.
   */
  static nextAverage(
    stockQty: Prisma.Decimal,
    avgCost: Prisma.Decimal,
    qty: Prisma.Decimal,
    price: Prisma.Decimal,
  ): Prisma.Decimal {
    // Negative/zero stock means prior write-offs outran recorded intake (phantom stock). The moving
    // average is undefined there (and stockQty+qty could be 0 → div-by-zero), so the new purchase price
    // becomes the fresh cost basis.
    if (stockQty.lte(0)) return price.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    return stockQty
      .mul(avgCost)
      .add(qty.mul(price))
      .div(stockQty.add(qty))
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  }

  list(orgId: string) {
    return this.prisma.material.findMany({ where: { orgId }, orderBy: { name: 'asc' } });
  }

  /**
   * ONE canonical form for a code, applied on every path that touches one.
   *
   * The camera hands over a raw string, the manual field hands over whatever was typed, and without this
   * «4600…», « 4600…» and «4600…\n» become three different materials with three different codes — and
   * the lookup misses all of them. Normalising in the DTO would not be enough either: create, update and
   * lookup must agree, so the agreement lives in one function.
   */
  static normalizeBarcode(raw: string): string {
    const code = raw.trim();
    if (!/^[A-Za-z0-9._-]{4,64}$/.test(code)) {
      throw badRequestWithCode(
        'Barcode must be 4-64 characters: digits, letters, . _ -',
        MATERIAL_CODES.BARCODE_INVALID,
      );
    }
    return code;
  }

  /**
   * The scan's one question: which of my materials is this?
   *
   * `null` for an unknown code, deliberately, and not a 404 — an unrecognised bottle is not a failure, it
   * is the ordinary first meeting with a new one, and the screen answers it with «заведём её один раз».
   *
   * Inactive materials are found too. A code stuck to a bottle of something archived still belongs to
   * that row, and silently reporting it as «unknown» would invite a duplicate — which is precisely the
   * ambiguity the unique index exists to prevent, arriving by the back door.
   */
  byBarcode(orgId: string, barcode: string) {
    return this.prisma.material.findFirst({
      where: { orgId, barcode: MaterialsService.normalizeBarcode(barcode) },
    });
  }

  /**
   * A pack is a SIZE and a NAME, and half of one is not a pack.
   *
   * With only `packSize` the intake path would happily convert («5» → 3,75 л) while the screen, which
   * checks for both, would still be asking for litres — the same number meaning two things, which is the
   * exact confusion the pack was introduced to end. With only `packUnit` it is a word attached to
   * nothing. Refuse both halves.
   */
  private static assertPackPair(dto: { packSize?: number; packUnit?: string }): void {
    const hasSize = dto.packSize !== undefined && dto.packSize !== null;
    const hasUnit = dto.packUnit !== undefined && dto.packUnit !== null;
    if (hasSize !== hasUnit) {
      throw badRequestWithCode(
        'packSize and packUnit go together — a pack needs a size and a name',
        MATERIAL_CODES.PACK_SIZE_UNIT_TOGETHER,
      );
    }
  }

  /**
   * Creating an item already LOW/OUT sends no message: it is not a transition, nobody pressed «кончается».
   * The morning digest picks it up.
   */
  async create(orgId: string, dto: CreateMaterialDto) {
    MaterialsService.assertPackPair(dto);
    if (dto.defaultSupplierId) await this.assertSupplier(orgId, dto.defaultSupplierId);
    const barcode = dto.barcode ? MaterialsService.normalizeBarcode(dto.barcode) : undefined;
    return this.prisma.material.create({
      data: { ...dto, unit: dto.unit ?? 'шт', ...(barcode ? { barcode } : {}), orgId },
    });
  }

  /**
   * ONE transaction. `shelfState` is split off and written through `applyShelfState` — the single door to
   * the state, shared with the master's narrow route, because a transition (and its message) that depended on
   * which door was used would be a bug (see `shelf.ts`). Two transactions here once half-applied a request:
   * `{ active: false, shelfState }` committed the archive, then the state step (active rows only) said 404.
   */
  async update(orgId: string, id: string, dto: UpdateMaterialDto, actorId: string) {
    const { shelfState, ...rest } = dto;
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM materials WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', MATERIAL_CODES.NOT_FOUND);
      const existing = await tx.material.findUniqueOrThrow({ where: { id } });
      // «8» is stored in the unit; renaming the unit under it would silently make it 8 ml. A count line
      // counts too: «counted 0, all agreed» wrote no move but is a figure in this unit. Same unit is no
      // change; the pack may change — stock lives in consumption units and does not depend on it.
      if (rest.unit !== undefined && rest.unit !== existing.unit) {
        const moved = await tx.stockMove.count({ where: { materialId: id } });
        const counted = await tx.stockCountLine.count({ where: { materialId: id } });
        if (moved + counted > 0) {
          throw conflictWithCode('The unit cannot change: the item already has stock recorded in it', MATERIAL_CODES.UNIT_LOCKED);
        }
      }
      // Merged, not read in isolation: setting only `packSize` on a material that already HAS a `packUnit`
      // is a complete pack — and rejecting it would be nonsense. What must never exist is a material with
      // one half of the pair after the write.
      MaterialsService.assertPackPair({
        packSize: rest.packSize ?? (existing.packSize === null ? undefined : Number(existing.packSize)),
        packUnit: rest.packUnit ?? (existing.packUnit === null ? undefined : existing.packUnit),
      });
      if (rest.defaultSupplierId) {
        const supplier = await tx.supplier.findFirst({ where: { id: rest.defaultSupplierId, orgId } });
        if (!supplier) throw notFoundWithCode('Supplier not found', MATERIAL_CODES.SUPPLIER_NOT_FOUND);
      }
      const barcode = rest.barcode ? MaterialsService.normalizeBarcode(rest.barcode) : undefined;
      const updated = await tx.material.update({
        where: { id },
        data: { ...rest, ...(barcode ? { barcode } : {}) },
      });
      if (shelfState === undefined) return { row: updated, announce: null };
      // The same row, archived or not: this request may be the one that archives it.
      return this.applyShelfState(tx, orgId, id, shelfState, { requireActive: false });
    });
    // An item archived in this very request is gone from the shelf — nobody needs «Кончается» about it.
    if (outcome.announce && outcome.row.active) this.announceInBackground(orgId, outcome.row, outcome.announce, actorId);
    return outcome.row;
  }

  /** The pack a screen saw (`null` — none) against the stored one; 5 and 5.000 are the same pack. */
  private static samePack(seen: number | null, stored: Prisma.Decimal | null): boolean {
    if (seen === null || stored === null) return seen === stored;
    return new Prisma.Decimal(seen).equals(new Prisma.Decimal(stored));
  }

  async stockMode(orgId: string): Promise<StockMode> {
    return stockModeOf(await this.prisma.orgSettings.findUnique({ where: { orgId }, select: { stockMode: true } }));
  }

  /**
   * The shelf, for every role. The select is the protection: no money column is READ, so none can leak —
   * a `null` next to a price field in the answer would not be protection (lesson of the calendar tile).
   */
  async shelfList(orgId: string) {
    const [stockMode, rows] = await Promise.all([
      this.stockMode(orgId),
      this.prisma.material.findMany({
        where: { orgId, active: true },
        orderBy: [{ shelf: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          shelf: true,
          shelfNote: true,
          shelfState: true,
          photoId: true,
          orderedAt: true,
          orderedBy: { select: { name: true } },
          unit: true,
          stockQty: true,
          packSize: true,
          packUnit: true,
          minQty: true,
          _count: { select: { stockMoves: true, countLines: true } },
        },
      }),
    ]);
    return {
      stockMode,
      items: rows.map(({ orderedBy, _count, ...r }) => ({
        ...r,
        orderedByName: orderedBy?.name ?? null,
        // Before the first count or intake we do not know the stock — «не считали», not «0».
        counted: _count.stockMoves + _count.countLines > 0,
      })),
    };
  }

  /**
   * The master's narrow door. Only active items: the shelf list hides archived ones, and a stale tab must
   * not announce «Кончается» for them. The message goes after commit.
   */
  async setShelfState(orgId: string, id: string, state: ShelfState, actorId: string) {
    const outcome = await this.prisma.$transaction((tx) =>
      this.applyShelfState(tx, orgId, id, state, { requireActive: true }),
    );
    if (outcome.announce) this.announceInBackground(orgId, outcome.row, outcome.announce, actorId);
    return { id: outcome.row.id, shelfState: outcome.row.shelfState };
  }

  /**
   * The one place a shelf state changes; both doors come here. The row is locked and the «before» is read
   * AFTER the lock: two masters pressing «кончается» together must produce one message, not two. Sends
   * nothing — the caller announces after commit, so a rollback cannot leave a message behind.
   */
  private async applyShelfState(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
    state: ShelfState,
    opts: { requireActive: boolean },
  ) {
    const locked = opts.requireActive
      ? await tx.$queryRaw<Array<{ shelf_state: ShelfState }>>`
          SELECT shelf_state FROM materials WHERE id = ${id} AND org_id = ${orgId} AND active FOR UPDATE`
      : await tx.$queryRaw<Array<{ shelf_state: ShelfState }>>`
          SELECT shelf_state FROM materials WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
    if (locked.length === 0) throw notFoundWithCode('Material not found', MATERIAL_CODES.NOT_FOUND);
    const t = shelfTransition(locked[0].shelf_state, state);
    const row = t.changed
      ? await tx.material.update({
          where: { id },
          data: { shelfState: state, ...(t.clearOrder ? { orderedAt: null, orderedById: null } : {}) },
        })
      : await tx.material.findUniqueOrThrow({ where: { id } });
    return { row, announce: t.announce };
  }

  /**
   * Every shelf announce goes out after commit and in the background: the bot has no timeout of its own, and
   * a response held by a hanging send invites a second press — a second intake, or a second «кончается».
   */
  private announceInBackground(
    orgId: string,
    row: { name: string; shelf: string | null; shelfNote: string | null },
    state: 'LOW' | 'OUT',
    actorId: string,
  ): void {
    this.announceShelf(orgId, row, state, actorId).catch((e: unknown) =>
      this.logger.warn(`shelf announce failed: ${(e as Error).message}`),
    );
  }

  private async announceShelf(
    orgId: string,
    row: { name: string; shelf: string | null; shelfNote: string | null },
    state: 'LOW' | 'OUT',
    actorId: string,
  ) {
    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
    await this.notifications?.notifyShelfState(
      orgId,
      shelfAlertText({ name: row.name, shelf: row.shelf, shelfNote: row.shelfNote, state, actorName: actor?.name ?? '—' }),
    );
  }

  /**
   * «Заказано». The condition lives in the WHERE, not in a read before the write: two admins pressing it
   * together — one wins, the other hears who did. That is the whole point of the screen.
   */
  async markOrdered(orgId: string, id: string, actorId: string) {
    const tryMark = async () =>
      (
        await this.prisma.material.updateMany({
          where: { id, orgId, active: true, orderedAt: null, shelfState: { not: 'ENOUGH' } },
          data: { orderedAt: new Date(), orderedById: actorId },
        })
      ).count === 1;
    const reread = () =>
      this.prisma.material.findFirst({
        where: { id, orgId, active: true },
        select: { shelfState: true, orderedAt: true, orderedBy: { select: { name: true } } },
      });

    if (await tryMark()) return { id, ordered: true };
    let row = await reread();
    // The re-read is not atomic with the failed write: the winner may have undone the order in between, and
    // the item is LOW and free again. Answering NOT_NEEDED then would be a lie — try the same guarded write
    // once more. The WHERE stays the only guard; this is a second attempt, not a check.
    if (row && row.shelfState !== 'ENOUGH' && !row.orderedAt) {
      if (await tryMark()) return { id, ordered: true };
      row = await reread();
    }
    if (!row) throw notFoundWithCode('Material not found', MATERIAL_CODES.NOT_FOUND);
    if (row.orderedAt) {
      throw conflictWithCode(
        `Already ordered by ${row.orderedBy?.name ?? '—'} at ${row.orderedAt.toISOString()}`,
        MATERIAL_CODES.ALREADY_ORDERED,
      );
    }
    throw conflictWithCode('The item is on the shelf — nothing to order', MATERIAL_CODES.NOT_NEEDED);
  }

  /**
   * Idempotent: undoing an order that is not there is not an error, the result is the same. Works for an
   * archived item too — clearing a stale mark is harmless cleanup, it announces nothing.
   */
  async unmarkOrdered(orgId: string, id: string) {
    await this.assertOwned(orgId, id);
    await this.prisma.material.update({ where: { id }, data: { orderedAt: null, orderedById: null } });
    return { id, ordered: false };
  }

  /** Records a purchase: stock move + stock/avg-cost update, atomically. */
  /**
   * Packs → consumption units, and it happens HERE rather than in the browser.
   *
   * «Пять бутылок по 1 000 ₽», bottle = 0.75 л, is 3.75 л at 1333.333… ₽/л. A screen that did this
   * division would have to round before sending, and that rounding lands straight in the moving average
   * and in what we owe the supplier. Money is not divided on the client.
   *
   * Returns consumption qty and the per-unit price, rounded once, at the end.
   */
  static fromPacks(
    packs: Prisma.Decimal,
    packPrice: Prisma.Decimal,
    packSize: Prisma.Decimal,
  ): { qty: Prisma.Decimal; unitPrice: Prisma.Decimal; amount: Prisma.Decimal } {
    return {
      qty: packs.mul(packSize).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP),
      unitPrice: packPrice.div(packSize).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      // What the LINE COST, kept whole. The unit price cannot carry it: 1 000 ₽ ÷ 0,75 л is 1333,33…,
      // and multiplying the rounded figure back out gives 4 999,99 — a kopeck short of the invoice, on
      // every purchase, compounding. The supplier's balance must equal what he billed, so the billed
      // number is stored, not reconstructed.
      amount: packs.mul(packPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    };
  }

  async intake(orgId: string, id: string, dto: IntakeDto, actorId: string) {
    const shelfMode = (await this.stockMode(orgId)) === 'SHELF';
    const outcome = await this.prisma.$transaction(async (tx) => {
      // Row lock prevents lost updates when two intakes race on the same material.
      const rows = await tx.$queryRaw<
        Array<{
          stock_qty: unknown;
          avg_cost: unknown;
          min_qty: unknown;
          default_supplier_id: string | null;
          pack_size: Prisma.Decimal | null;
          name: string;
          unit: string;
        }>
      >`SELECT stock_qty, avg_cost, min_qty, default_supplier_id, pack_size, name, unit FROM materials WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (rows.length === 0) throw notFoundWithCode('Not Found', MATERIAL_CODES.NOT_FOUND);
      // The sheet's «2 бутылки» are litres only through the pack it showed; compared with the LOCKED row.
      if (dto.packSize !== undefined && !MaterialsService.samePack(dto.packSize, rows[0].pack_size)) {
        throw conflictWithCode(
          `The pack of «${rows[0].name}» changed while the sheet was open. Open the item again.`,
          MATERIAL_CODES.PACK_CHANGED,
          { materialId: id },
        );
      }
      // «500» is millilitres or litres only through the unit the sheet showed.
      if (dto.unit !== undefined && dto.unit !== rows[0].unit) {
        throw conflictWithCode(
          `The unit of «${rows[0].name}» changed while the sheet was open. Open the item again.`,
          MATERIAL_CODES.PACK_CHANGED,
          { materialId: id },
        );
      }
      const stockQty = new Prisma.Decimal(String(rows[0].stock_qty));
      const avgCost = new Prisma.Decimal(String(rows[0].avg_cost));

      // Two ways to say the same thing; exactly one of them must be said.
      const inPacks = dto.packs !== undefined || dto.packPrice !== undefined;
      const inUnits = dto.qty !== undefined || dto.unitPrice !== undefined;
      if (inPacks && inUnits) {
        throw badRequestWithCode(
          'Send either qty + unitPrice, or packs + packPrice — not both',
          MATERIAL_CODES.INTAKE_QTY_AND_PACKS,
        );
      }

      let qty: Prisma.Decimal;
      let price: Prisma.Decimal;
      /** The invoice line, kept whole — the number the supplier's balance has to match. */
      let amount: Prisma.Decimal;

      if (inPacks) {
        if (dto.packs === undefined || dto.packPrice === undefined) {
          throw badRequestWithCode('packs and packPrice go together', MATERIAL_CODES.PACKS_AND_PRICE_TOGETHER);
        }
        if (rows[0].pack_size === null) {
          // Refusing beats guessing «1»: a silent 1:1 would book five bottles as five litres.
          throw badRequestWithCode(
            'This material has no pack size — set it, or send qty + unitPrice',
            MATERIAL_CODES.NO_PACK_SIZE,
          );
        }
        const packSize = new Prisma.Decimal(rows[0].pack_size);
        // The DTO forbids a non-positive packSize, but a seed, an import or a direct Prisma write does
        // not go through the DTO — and a zero here would be a division by zero deciding money.
        if (packSize.lte(0)) {
          throw badRequestWithCode(
            'This material has an invalid pack size — fix it before intake',
            MATERIAL_CODES.INVALID_PACK_SIZE,
          );
        }
        ({ qty, unitPrice: price, amount } = MaterialsService.fromPacks(
          new Prisma.Decimal(dto.packs),
          new Prisma.Decimal(dto.packPrice),
          packSize,
        ));
      } else {
        if (dto.qty === undefined || dto.unitPrice === undefined) {
          throw badRequestWithCode('qty and unitPrice go together', MATERIAL_CODES.QTY_AND_PRICE_TOGETHER);
        }
        qty = new Prisma.Decimal(dto.qty);
        price = new Prisma.Decimal(dto.unitPrice);
        // No pack, no rounding gap: the line IS qty × price, exactly.
        amount = qty.mul(price).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      }

      // On the shelf the price is what the consumption report is made of: a free intake would dilute the
      // average with zeros, and a price that rounds to 0.00 per unit is the same thing in disguise.
      // ACCOUNTING keeps its old rules (price ≥ 0).
      if (shelfMode) {
        const given = new Prisma.Decimal((inPacks ? dto.packPrice : dto.unitPrice) ?? 0);
        if (given.lte(0)) throw badRequestWithCode('A price is required for intake', MATERIAL_CODES.PRICE_REQUIRED);
        if (price.lte(0)) {
          throw badRequestWithCode(
            'The price is less than a kopeck per unit — use a larger unit',
            MATERIAL_CODES.OPENING_PRICE_TOO_SMALL,
          );
        }
      }

      const nextAvg = MaterialsService.nextAverage(stockQty, avgCost, qty, price);

      // `undefined` falls back to the default; an explicit `null` means «no supplier» and stays null.
      const supplierId = dto.supplierId === undefined ? (rows[0].default_supplier_id ?? null) : dto.supplierId;
      if (supplierId) {
        const supplier = await tx.supplier.findFirst({ where: { id: supplierId, orgId } });
        if (!supplier) throw notFoundWithCode('Supplier not found', MATERIAL_CODES.SUPPLIER_NOT_FOUND);
      }
      if (dto.legalEntityId) {
        // Without a resolved supplier, Prisma would strip `supplierId: undefined` and match ANY org LE.
        if (!supplierId) throw badRequestWithCode(
          'legalEntityId requires a supplier',
          MATERIAL_CODES.LEGAL_ENTITY_NEEDS_SUPPLIER,
        );
        const le = await tx.supplierLegalEntity.findFirst({
          where: { id: dto.legalEntityId, orgId, supplierId },
        });
        if (!le) throw notFoundWithCode(
          'Legal entity not found for this supplier',
          MATERIAL_CODES.LEGAL_ENTITY_NOT_FOUND,
        );
      }

      await tx.stockMove.create({
        data: {
          materialId: id,
          type: 'IN',
          qty,
          unitPrice: price,
          amount,
          note: dto.note,
          supplierId,
          legalEntityId: dto.legalEntityId ?? null,
          // Stamped here, after this material's row lock — the clock the count session uses. A move that
          // waited on a count must fall after that session's stamp, not at the start of its own wait.
          createdAt: new Date(),
        },
      });
      const stockAfter = stockQty.add(qty);
      const updated = await tx.material.update({
        where: { id },
        data: { stockQty: stockAfter, avgCost: nextAvg },
      });
      if (!shelfMode) return { row: updated, announce: null };
      // On the shelf an intake is a fact about stock, so the state follows it — through the buttons' door:
      // back to ENOUGH clears «Заказано». Threshold from the LOCKED row.
      const target = shelfStateForStock(stockAfter, new Prisma.Decimal(String(rows[0].min_qty)));
      return this.applyShelfState(tx, orgId, id, target, { requireActive: false });
    });
    // After commit: a rollback cannot leave a message behind. An archived item is off the shelf — no news.
    // Fire-and-forget: the bot has no timeout of its own, and an answer held by a hanging send invites a
    // retry of «Пришло» — a second intake of the same bottles.
    if (outcome.announce && outcome.row.active) this.announceInBackground(orgId, outcome.row, outcome.announce, actorId);
    return outcome.row;
  }

  /** Stock-only correction (gave away / found). Never affects supplier debt. */
  async adjust(orgId: string, id: string, qtyDelta: number, reason: string, userId: string) {
    // Filled inside the transaction, sent after it commits: a rollback must not leave a warning about
    // a write-off that never happened. Same reasoning as OrdersService.deliver (orders.service.ts:679) —
    // and, like there, this array may live outside the callback only because Prisma does not retry an
    // interactive transaction. If anyone ever adds a retry, reset it at the top of the callback.
    const lowStock: LowStockItem[] = [];

    const material = await this.prisma.$transaction(async (tx) => {
      // The threshold columns ride along on the lock we already hold. Re-reading min_qty/active in a
      // second, unlocked query could decide the crossing from a balance a concurrent write has moved.
      const rows = await tx.$queryRaw<
        Array<{ stock_qty: unknown; avg_cost: unknown; min_qty: unknown; name: string; unit: string; active: boolean }>
      >`
        SELECT stock_qty, avg_cost, min_qty, name, unit, active
        FROM materials WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (rows.length === 0) throw notFoundWithCode('Not Found', MATERIAL_CODES.NOT_FOUND);
      const stockQty = new Prisma.Decimal(String(rows[0].stock_qty));
      const avgCost = new Prisma.Decimal(String(rows[0].avg_cost));
      const delta = new Prisma.Decimal(qtyDelta);
      await tx.stockMove.create({
        // unitPrice = avgCost for valuation only; ADJUST is never summed into a supplier balance.
        // Stamped after the row lock (see the intake for why).
        data: { materialId: id, type: 'ADJUST', qty: delta, unitPrice: avgCost, note: reason, createdAt: new Date() },
      });
      // Diff-log the valued adjustment (who wrote off/added how much stock, and its cost impact).
      // Deliberately in-tx: this is a financial-control record, so it must commit atomically with the
      // StockMove + stock change (unlike the interceptor's best-effort who/when/path log). Either the
      // ledger move and its audit both exist, or neither does.
      await this.audit.record(
        {
          orgId,
          userId,
          action: 'MATERIAL_ADJUST',
          entityType: 'materials',
          entityId: id,
          metadata: { qtyDelta: delta.toString(), avgCost: avgCost.toFixed(2), valueDelta: delta.mul(avgCost).toFixed(2), reason },
        },
        tx,
      );
      // One `after`, computed once: the number we store and the number we announce must be the same
      // number, or the push contradicts the balance the admin opens the app to check.
      const after = stockQty.add(delta);
      const minQty = new Prisma.Decimal(String(rows[0].min_qty));
      if (crossedBelow({ before: stockQty, after, minQty, active: rows[0].active })) {
        lowStock.push({ name: rows[0].name, unit: rows[0].unit, stockQty: after, minQty });
      }
      return tx.material.update({ where: { id }, data: { stockQty: after } });
    });

    // Post-commit and fire-and-forget: a Telegram outage must not fail a stock correction that is
    // already recorded in the ledger.
    void this.notifications?.notifyLowStock(orgId, lowStock);
    return material;
  }

  /** Corrects a recorded IN intake: reduces stock and supplier debt at the original purchase price. */
  async correctIntake(orgId: string, id: string, correctsMoveId: string, qtyDelta: number, reason: string) {
    if (qtyDelta >= 0) throw badRequestWithCode(
      'Correction qtyDelta must be negative',
      MATERIAL_CODES.CORRECTION_MUST_BE_NEGATIVE,
    );
    // Collected in-tx, sent post-commit — see the note in adjust() above.
    const lowStock: LowStockItem[] = [];

    const material = await this.prisma.$transaction(async (tx) => {
      // Движение, которого нет в СВОЕЙ организации (чужое или выдуманное), — 404, одинаково для обоих:
      // существование чужой строки не выдаём. Своё, но не приход этого материала, — 400.
      const found = await tx.stockMove.findFirst({ where: { id: correctsMoveId, material: { orgId } } });
      if (!found) throw notFoundWithCode('Stock move not found', MATERIAL_CODES.MOVE_NOT_FOUND);
      const original = found.materialId === id && found.type === 'IN' ? found : null;
      if (!original) throw badRequestWithCode(
        'correctsMoveId must be an IN move of this material',
        MATERIAL_CODES.CORRECTION_NOT_INTAKE,
      );
      // Threshold columns read under the same lock as the balance (see adjust()). No avg_cost: this
      // path prices the correction from the original move's snapshot, never from the moving average.
      const rows = await tx.$queryRaw<
        Array<{ stock_qty: unknown; min_qty: unknown; name: string; unit: string; active: boolean }>
      >`
        SELECT stock_qty, min_qty, name, unit, active
        FROM materials WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (rows.length === 0) throw notFoundWithCode('Not Found', MATERIAL_CODES.NOT_FOUND);
      const stockQty = new Prisma.Decimal(String(rows[0].stock_qty));
      const delta = new Prisma.Decimal(qtyDelta);
      // Guard against over-correction: cumulative corrections may not exceed the original received qty,
      // else we'd manufacture phantom negative AP debt. The material FOR UPDATE lock above serializes
      // concurrent corrections of the same material, so this prior-corrections read is race-safe.
      const prior = await tx.stockMove.findMany({
        where: { correctsMoveId, type: 'INTAKE_CORRECTION' },
        select: { qty: true },
      });
      const priorAbs = prior.reduce((s, c) => s.add(c.qty.abs()), new Prisma.Decimal(0));
      if (priorAbs.add(delta.abs()).gt(original.qty)) {
        throw badRequestWithCode(
          'Correction exceeds the original received quantity',
          MATERIAL_CODES.CORRECTION_EXCEEDS_INTAKE,
        );
      }
      // The money comes off the ORIGINAL LINE, in proportion — not from the rounded unit price. Take back
      // one 0,75 l bottle out of «5 × 1 000 ₽» and the studio owes 1 000 ₽ less, exactly; recomputing it
      // as 0,75 × 1333,33 gives 999,9975, and that residue would sit in the supplier's balance forever.
      // Older rows have no `amount` (they predate the column), and for them qty × unitPrice IS exact —
      // packs did not exist when they were written.
      const originalAmount = original.amount ?? original.qty.mul(original.unitPrice);
      const correctionAmount = original.qty.isZero()
        ? new Prisma.Decimal(0)
        : originalAmount.mul(delta).div(original.qty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      await tx.stockMove.create({
        data: {
          materialId: id,
          type: 'INTAKE_CORRECTION',
          qty: delta, // negative
          unitPrice: original.unitPrice, // original purchase price snapshot
          amount: correctionAmount, // negative, and proportional to what was actually billed
          supplierId: original.supplierId, // inherited immutable snapshot
          legalEntityId: original.legalEntityId,
          correctsMoveId,
          note: reason,
          // Stamped after the row lock (see the intake for why).
          createdAt: new Date(),
        },
      });
      // avgCost intentionally not recomputed (path-dependent unwind out of scope).
      const after = stockQty.add(delta);
      const minQty = new Prisma.Decimal(String(rows[0].min_qty));
      if (crossedBelow({ before: stockQty, after, minQty, active: rows[0].active })) {
        lowStock.push({ name: rows[0].name, unit: rows[0].unit, stockQty: after, minQty });
      }
      return tx.material.update({ where: { id }, data: { stockQty: after } });
    });

    void this.notifications?.notifyLowStock(orgId, lowStock);
    return material;
  }

  /**
   * The stock-take: one statement about the shelf, applied as one thing.
   *
   * TWO properties this owes the person who spent forty minutes counting, and neither was here before:
   *
   * 1. IT IS ATOMIC. Every material is locked and written inside ONE transaction. The previous shape ran
   *    a transaction per material, so an error at bottle nineteen left nineteen bottles recounted and the
   *    rest not — a half-applied stock-take, which is the one state nobody can reason about afterwards.
   *    Rows are locked in a stable order (by id), so two recounts racing cannot deadlock each other.
   *
   * 2. IT REFUSES TO OVERWRITE WHAT IT DID NOT SEE. The count carries the stock figure the screen showed
   *    when the bottle was counted (`expectedStockQty`). If the shelf moved since — a master handed a car
   *    back mid-count and 2 л of paste went out the door — applying `actualQty` would silently ADJUST
   *    those 2 л straight back in and erase a real write-off. So: 409, and count that one again. Silence
   *    here would be a corrupted shelf and a margin nobody could explain.
   *
   * 3. IT IS A SESSION. One call is one `StockCount`, with a line for every material counted — including
   *    the ones that agreed and moved nothing — and its ADJUST moves carry the session. «Counted, all
   *    agreed» is a point of reference too: the consumption report reads windows between sessions.
   *
   * In SHELF mode the count also sets each item's state from stock and threshold (`shelfStateForStock`),
   * and asks for an opening price the first time an unpriced item is found on the shelf.
   */
  async inventory(
    orgId: string,
    counts: Array<{
      materialId: string;
      actualQty: number;
      expectedStockQty?: number;
      packSize?: number | null;
      unit?: string;
      openingPackPrice?: number;
      openingUnitPrice?: number;
    }>,
    userId: string,
  ) {
    const ids = counts.map((c) => c.materialId);
    // The same material counted twice is nonsense input, and picking a winner would be worse than
    // refusing: which of «6 → 4» and «4 → 10» is the shelf?
    if (new Set(ids).size !== ids.length) throw badRequestWithCode(
      'The same material is counted twice',
      MATERIAL_CODES.COUNTED_TWICE,
    );

    // Two prices for one item: which one is it? Refused whatever the item, before anything is locked.
    const twice = counts.find((c) => c.openingPackPrice !== undefined && c.openingUnitPrice !== undefined);
    if (twice) {
      throw badRequestWithCode(
        'Send one opening price — openingPackPrice or openingUnitPrice, not both',
        MATERIAL_CODES.OPENING_PRICE_TWICE,
      );
    }

    const found = await this.prisma.material.findMany({ where: { orgId, id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) throw notFoundWithCode('Material not found', MATERIAL_CODES.NOT_FOUND);

    const shelfMode = (await this.stockMode(orgId)) === 'SHELF';

    // Stable lock order. Two admins recounting at once is not a scenario anyone plans for, but it is a
    // deadlock if the rows are taken in whatever order the phones happened to scan them.
    const ordered = [...counts].sort((a, b) => a.materialId.localeCompare(b.materialId));

    const { adjusted, lowStock, announced } = await this.prisma.$transaction(async (tx) => {
      const crossings: LowStockItem[] = [];
      const shelfNews: Array<{ name: string; shelf: string | null; state: 'LOW' | 'OUT' }> = [];
      let changed = 0;

      // Every row is locked BEFORE the session is stamped, and the stamp is taken explicitly afterwards.
      // The report's window is «unattached moves after the previous session, up to and including this
      // one's createdAt»: a manual adjust that committed while we waited for a row must fall at or before
      // the stamp, and one that waits on us must fall after it. The other half of that is on the writers:
      // every move without a session (intake, correction, adjust, delivery write-off) sets its own
      // `createdAt` explicitly AFTER taking its material's row lock, on the same app clock as this stamp —
      // never the start of a wait that the count was holding up. Stamped before the locks (or by Prisma's per-statement default), an adjust
      // committed in that gap would land on the wrong side and be counted in the NEXT report instead.
      const locked = new Map<string, CountedRow>();
      for (const c of ordered) {
        const rows = await tx.$queryRaw<CountedRow[]>`
          SELECT stock_qty, avg_cost, min_qty, pack_size, name, unit, shelf, active
          FROM materials WHERE id = ${c.materialId} AND org_id = ${orgId} FOR UPDATE`;
        if (rows.length === 0) throw notFoundWithCode(`Material ${c.materialId} not found`, MATERIAL_CODES.NOT_FOUND);
        locked.set(c.materialId, rows[0]);
      }
      const session = await tx.stockCount.create({ data: { orgId, userId, createdAt: new Date() } });

      for (const c of ordered) {
        const r = locked.get(c.materialId)!;

        const stockQty = new Prisma.Decimal(String(r.stock_qty));

        // The shelf moved while he was counting. Applying his figure now would not be a recount, it would
        // be a rollback of whatever happened in between — done silently, in his name.
        if (c.expectedStockQty !== undefined) {
          const expected = new Prisma.Decimal(c.expectedStockQty);
          if (!expected.equals(stockQty)) {
            throw conflictWithCode(
              `Stock for «${r.name}» changed while you were counting (${stockQty.toString()} ${r.unit}, not ${expected.toString()}). Count it again.`,
              MATERIAL_CODES.STOCK_CHANGED_DURING_COUNT,
              // By id: two items may share a name, and the screen must drop the right one.
              { materialId: c.materialId },
            );
          }
        }

        // The count was converted from packs with the pack the screen had; a pack changed since would turn
        // «1 бутылка» into a different number of litres while `expectedStockQty` still matched.
        if (c.packSize !== undefined) {
          if (!MaterialsService.samePack(c.packSize, r.pack_size)) {
            throw conflictWithCode(
              `The pack of «${r.name}» changed while you were counting. Count it again.`,
              MATERIAL_CODES.PACK_CHANGED_DURING_COUNT,
              { materialId: c.materialId },
            );
          }
        }
        if (c.unit !== undefined && c.unit !== r.unit) {
          throw conflictWithCode(
            `The unit of «${r.name}» changed while you were counting. Count it again.`,
            MATERIAL_CODES.PACK_CHANGED_DURING_COUNT,
            { materialId: c.materialId },
          );
        }

        const actual = new Prisma.Decimal(c.actualQty);
        let avgCost = new Prisma.Decimal(String(r.avg_cost));
        // The opening price: an item that has never had one, counted as present. Asked in SHELF only — the
        // accounting screen prices items at intake, and its fixtures count unpriced rows. Read from the
        // LOCKED row: an intake committed while we waited has priced it, and then nothing is asked.
        if (shelfMode && avgCost.isZero() && actual.gt(0)) {
          const packSize = r.pack_size === null ? null : new Prisma.Decimal(r.pack_size);
          if (packSize && packSize.lte(0)) {
            throw badRequestWithCode(
              `«${r.name}» has an invalid pack size — fix it before counting`,
              MATERIAL_CODES.INVALID_PACK_SIZE,
            );
          }
          // A pack-less item's «pack» is its unit: a price per pack of it IS the unit price.
          const opening =
            c.openingPackPrice !== undefined
              ? packSize
                ? new Prisma.Decimal(c.openingPackPrice).div(packSize)
                : new Prisma.Decimal(c.openingPackPrice)
              : c.openingUnitPrice !== undefined
                ? new Prisma.Decimal(c.openingUnitPrice)
                : null;
          if (!opening) {
            throw badRequestWithCode(
              `«${r.name}» is counted for the first time — send its price (openingPackPrice or openingUnitPrice)`,
              MATERIAL_CODES.OPENING_PRICE_REQUIRED,
              { materialId: c.materialId },
            );
          }
          const rounded = opening.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          // avg_cost has two decimals: 1 ₽ per 5 000 ml is 0.0002 ₽/ml, stored as 0 — and 0 is exactly the
          // «never priced» this step exists to end. Refuse rather than store a price that asks again next time.
          if (rounded.lte(0)) {
            throw badRequestWithCode(
              `The price of «${r.name}» is less than a kopeck per ${r.unit} — use a larger unit`,
              MATERIAL_CODES.OPENING_PRICE_TOO_SMALL,
              { materialId: c.materialId },
            );
          }
          await tx.material.update({ where: { id: c.materialId }, data: { avgCost: rounded } });
          await this.audit.record(
            {
              orgId,
              userId,
              action: 'MATERIAL_OPENING_PRICE',
              entityType: 'materials',
              entityId: c.materialId,
              metadata: { from: avgCost.toFixed(2), to: rounded.toFixed(2), countId: session.id },
            },
            tx,
          );
          avgCost = rounded;
        }

        await tx.stockCountLine.create({ data: { countId: session.id, materialId: c.materialId, qty: actual } });

        const delta = actual.sub(stockQty);
        if (!delta.isZero()) {
          changed += 1;
          await tx.stockMove.create({
            data: {
              materialId: c.materialId,
              type: 'ADJUST',
              qty: delta,
              unitPrice: avgCost,
              note: 'inventory recount',
              countId: session.id,
            },
          });
          await this.audit.record(
            {
              orgId,
              userId,
              action: 'MATERIAL_ADJUST',
              entityType: 'materials',
              entityId: c.materialId,
              metadata: {
                qtyDelta: delta.toString(),
                avgCost: avgCost.toFixed(2),
                valueDelta: delta.mul(avgCost).toFixed(2),
                reason: 'inventory recount',
                countId: session.id,
              },
            },
            tx,
          );

          const minQty = new Prisma.Decimal(String(r.min_qty));
          // In SHELF the threshold speaks through the shelf state below, in the shelf's own words; the
          // accounting push on top would say the same thing twice.
          if (!shelfMode && crossedBelow({ before: stockQty, after: actual, minQty, active: r.active })) {
            crossings.push({ name: r.name, unit: r.unit, stockQty: actual, minQty });
          }
          await tx.material.update({ where: { id: c.materialId }, data: { stockQty: actual } });
        }

        if (shelfMode) {
          // The same door as the masters' buttons, so the same transition rules: back to ENOUGH clears
          // «Заказано», a move into scarcity is news. The news is collected, not sent — one message below.
          const target = shelfStateForStock(actual, new Prisma.Decimal(String(r.min_qty)));
          const outcome = await this.applyShelfState(tx, orgId, c.materialId, target, { requireActive: false });
          if (outcome.announce && outcome.row.active) {
            shelfNews.push({ name: r.name, shelf: r.shelf, state: outcome.announce });
          }
        }
      }

      return { adjusted: changed, lowStock: crossings, announced: shelfNews };
    });

    // A recount is ONE operation for the admin, however many bottles it touched, so it gets ONE push.
    // Thirty materials, ten of them below threshold, would otherwise burst ten messages in a row — and a
    // channel that spams like that is a channel he mutes, which costs him the alert that mattered.
    // After the commit, and fire-and-forget: the recount is durable, and a Telegram hang must not hold the
    // response — the admin would press «Применить» again and get a second session.
    void this.notifications?.notifyLowStock(orgId, lowStock);
    void this.notifications?.notifyShelfCount(orgId, announced);

    return { adjusted };
  }

  /**
   * What the SHELF morning digest names: scarce and not ordered yet. An ordered item is already on its way —
   * naming it again every morning would teach the reader to skip the list. OUT sorts before LOW (enum order).
   */
  async shelfToBuy(orgId: string) {
    const rows = await this.prisma.material.findMany({
      where: { orgId, active: true, orderedAt: null, shelfState: { in: ['LOW', 'OUT'] } },
      orderBy: [{ shelfState: 'desc' }, { name: 'asc' }],
      select: { name: true, shelf: true, shelfState: true },
    });
    // The where already excludes ENOUGH; the guard only tells the compiler what the query guarantees.
    return rows.filter((r): r is typeof r & { shelfState: 'LOW' | 'OUT' } => r.shelfState !== 'ENOUGH');
  }

  /** Materials whose stock dropped below their manual min threshold (minQty > 0). */
  lowStock(orgId: string) {
    // Prisma can't compare two columns directly, so filter in memory (materials list is small).
    return this.prisma.material
      .findMany({ where: { orgId, active: true, minQty: { gt: 0 } }, orderBy: { name: 'asc' } })
      .then((rows) =>
        rows
          .filter((m) => m.stockQty.lt(m.minQty))
          .map((m) => ({ id: m.id, name: m.name, unit: m.unit, stockQty: m.stockQty, minQty: m.minQty })),
      );
  }

  /**
   * Materials in negative stock — write-offs outran recorded intake. A negative balance also means
   * some deliveries wrote off at avg cost derived from too little (or zero) recorded purchase, so the
   * margin on those orders is understated-cost / overstated. Surfaced for the owner to reconcile.
   */
  negativeStock(orgId: string) {
    return this.prisma.material
      .findMany({ where: { orgId, stockQty: { lt: 0 } }, orderBy: { stockQty: 'asc' } })
      .then((rows) =>
        rows.map((m) => ({
          id: m.id,
          name: m.name,
          unit: m.unit,
          stockQty: m.stockQty.toString(),
          avgCost: m.avgCost.toFixed(2),
          neverReceived: m.avgCost.isZero(), // written off but never had a costed intake → margin unreliable
        })),
      );
  }

  /**
   * Reconcile each material's stored stockQty against the signed sum of its stock moves.
   * Every stock change goes through a StockMove (materials are created at 0), so the two must match;
   * a drift signals a bug or tampering. WRITE_OFF is stored positive but subtracts; IN/ADJUST/
   * INTAKE_CORRECTION are added as stored (ADJUST/INTAKE_CORRECTION carry their own sign).
   */
  async reconcile(orgId: string) {
    const materials = await this.prisma.material.findMany({ where: { orgId }, select: { id: true, name: true, unit: true, stockQty: true } });
    const grouped = await this.prisma.stockMove.groupBy({
      by: ['materialId', 'type'],
      where: { material: { orgId } },
      _sum: { qty: true },
    });
    const expectedByMaterial = new Map<string, Prisma.Decimal>();
    for (const g of grouped) {
      const sum = g._sum.qty ?? new Prisma.Decimal(0);
      const effect = g.type === 'WRITE_OFF' ? sum.neg() : sum;
      expectedByMaterial.set(g.materialId, (expectedByMaterial.get(g.materialId) ?? new Prisma.Decimal(0)).add(effect));
    }
    const mismatches = [];
    for (const m of materials) {
      const expected = expectedByMaterial.get(m.id) ?? new Prisma.Decimal(0);
      if (!expected.equals(m.stockQty)) {
        mismatches.push({
          id: m.id,
          name: m.name,
          unit: m.unit,
          stockQty: m.stockQty.toString(),
          expected: expected.toString(),
          diff: m.stockQty.sub(expected).toString(),
        });
      }
    }
    return { checked: materials.length, mismatches };
  }

  /** Purchase history for the price-over-time view. */
  async moves(orgId: string, id: string) {
    await this.assertOwned(orgId, id);
    return this.prisma.stockMove.findMany({
      where: { materialId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Returns the row, because the caller usually needs to reason about what it already holds. */
  private async assertOwned(orgId: string, id: string) {
    const material = await this.prisma.material.findFirst({ where: { id, orgId } });
    if (!material) throw notFoundWithCode('Not Found', MATERIAL_CODES.NOT_FOUND);
    return material;
  }

  private async assertSupplier(orgId: string, supplierId: string) {
    const supplier = await this.prisma.supplier.findFirst({ where: { id: supplierId, orgId } });
    if (!supplier) throw notFoundWithCode('Supplier not found', MATERIAL_CODES.SUPPLIER_NOT_FOUND);
  }
}
