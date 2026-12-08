import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AcceptanceActKind, InspectionSection, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PhotosService } from '../photos/photos.service';
import { orderScopeFor } from '../orders/order-access';
import { orderTotals } from '../orders/order-math';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { FingerprintItemInput, contentHash, itemsFingerprint } from './act-hash';
import { isKnownZone } from './inspection-zones';
import { AddDefectDto } from './dto/act.dto';
import { ACT_CODES } from './act-error-codes';

type Viewer = { role: string; userId: string };

/** `has`: a finalized INTAKE or ADDENDUM exists. `stale`: it no longer describes the current work. */
export interface ActConsent {
  has: boolean;
  stale: boolean;
}

const CONSENT_KINDS: AcceptanceActKind[] = ['INTAKE', 'ADDENDUM'];

const actDiscount = (order: { discountAmount: Prisma.Decimal; discountAtDelivery: Prisma.Decimal | null }) =>
  order.discountAtDelivery ?? order.discountAmount;

@Injectable()
export class ActsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly photos: PhotosService,
  ) {}

  /**
   * A draft. Version is claimed here, under the order's row lock, so two admins racing on the act
   * screen cannot both take version N — and if they somehow do, `acceptance_acts_one_draft_per_order`
   * and the (order_id, version) unique both stand behind this.
   */
  async createDraft(orgId: string, orderId: string, kind: AcceptanceActKind, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orgId, orderId, viewer);
      if (order.status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ACT_CODES.ORDER_FROZEN);

      const finalized = await tx.acceptanceAct.findMany({
        where: { orgId, orderId, finalizedAt: { not: null } },
        select: { kind: true },
      });
      // One intake per car. An addendum is what a second consent is called.
      if (kind === 'INTAKE' && finalized.some((a) => a.kind === 'INTAKE')) {
        throw conflictWithCode(
          'This order already has a finalized intake act; create an ADDENDUM',
          ACT_CODES.INTAKE_ALREADY_FINALIZED,
        );
      }
      // An addendum amends something. Without an intake it is just the intake, under a wrong name.
      if (kind === 'ADDENDUM' && !finalized.some((a) => a.kind === 'INTAKE')) {
        throw badRequestWithCode('An addendum needs a finalized intake act first', ACT_CODES.ADDENDUM_NEEDS_INTAKE);
      }

      const max = await tx.acceptanceAct.aggregate({ where: { orgId, orderId }, _max: { version: true } });

      try {
        return await tx.acceptanceAct.create({
          data: {
            orgId,
            orderId,
            branchId: order.branchId,
            vehicleId: order.vehicleId,
            kind,
            version: (max._max.version ?? 0) + 1,
            // A draft has no share link yet, but the column is NOT NULL and unique: park a value that
            // cannot collide and cannot be mistaken for a live token.
            shareToken: `draft:${randomBytes(24).toString('base64url')}`,
            createdBy: viewer.userId,
          },
          select: ACT_FIELDS,
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw conflictWithCode('This order already has an open draft act', ACT_CODES.DRAFT_ALREADY_OPEN);
        }
        throw e;
      }
    });
  }

  async addDefect(orgId: string, actId: string, dto: AddDefectDto, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const act = await this.loadDraft(tx, orgId, actId, viewer);
      if (!isKnownZone(dto.section, dto.zone)) {
        throw badRequestWithCode(`Unknown zone '${dto.zone}' for section ${dto.section}`, ACT_CODES.UNKNOWN_ZONE);
      }
      return tx.vehicleDefect.create({
        data: { actId: act.id, section: dto.section, zone: dto.zone, kind: dto.kind, note: dto.note ?? null },
        select: { id: true, section: true, zone: true, kind: true, note: true },
      });
    });
  }

  async removeDefect(orgId: string, actId: string, defectId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      await this.loadDraft(tx, orgId, actId, viewer);
      const defect = await tx.vehicleDefect.findFirst({ where: { id: defectId, actId }, select: { id: true } });
      if (!defect) throw notFoundWithCode('Defect not found', ACT_CODES.DEFECT_NOT_FOUND);
      const media = await tx.photo.count({ where: { defectId } });
      // The FK is ON DELETE RESTRICT; say why instead of surfacing a constraint name.
      if (media > 0) {
        throw badRequestWithCode('Detach the defect media before removing the defect', ACT_CODES.DEFECT_HAS_MEDIA);
      }
      await tx.vehicleDefect.delete({ where: { id: defectId } });
      return { ok: true };
    });
  }

  async deleteDraft(orgId: string, actId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      await this.loadDraft(tx, orgId, actId, viewer);
      const media = await tx.photo.count({ where: { OR: [{ actId }, { defect: { actId } }] } });
      if (media > 0) throw badRequestWithCode('Detach the act media before deleting the draft', ACT_CODES.DRAFT_HAS_MEDIA);
      await tx.acceptanceAct.delete({ where: { id: actId } });
      return { ok: true };
    });
  }

  /**
   * Freeze the content. Everything the client will look at is copied here and hashed here; after
   * this returns, no code path — ours or a future one — can change what the act says. The order row
   * is locked for the whole computation, because `appendItems()` takes the same lock: the snapshot
   * must not straddle a composition that is moving underneath it.
   */
  async finalize(orgId: string, actId: string, viewer: Viewer) {
    const act = await this.prisma.$transaction(async (tx) => {
      const draft = await tx.acceptanceAct.findFirst({
        where: { id: actId, orgId },
        select: { id: true, orderId: true, kind: true, version: true, finalizedAt: true },
      });
      if (!draft) throw notFoundWithCode('Act not found', ACT_CODES.ACT_NOT_FOUND);
      const order = await this.lockOrder(tx, orgId, draft.orderId, viewer);
      if (draft.finalizedAt) throw badRequestWithCode('Act is already finalized', ACT_CODES.ALREADY_FINALIZED);
      if (order.status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ACT_CODES.ORDER_FROZEN);

      /**
       * Машина замораживается ВМЕСТЕ с актом.
       *
       * Акт не хранит снимка машины: марку, модель и номер он печатает из строки `Vehicle` в момент
       * рендера. `VehiclesService.update` берёт ЭТОТ ЖЕ лок перед своей проверкой «нет ли подписанного
       * акта», поэтому правка либо целиком до финализации, либо получает отказ — окна, в котором она
       * успевает переписать только что подписанный документ, не остаётся.
       *
       * Лок берётся ПОСЛЕ заказа: один порядок захвата у обоих путей, иначе взаимная блокировка.
       */
      await tx.$executeRaw`SELECT id FROM vehicles WHERE id = ${order.vehicleId} AND org_id = ${orgId} FOR UPDATE`;

      const items = await tx.orderItem.findMany({
        where: { orderId: draft.orderId },
        select: {
          serviceId: true,
          price: true,
          qty: true,
          bundleGroupId: true,
          bundleName: true,
          service: { select: { name: true, inspectionSections: true } },
        },
        orderBy: { id: 'asc' }, // deterministic positions, so the hash is reproducible
      });
      if (items.length === 0) {
        throw badRequestWithCode('Cannot finalize an act for an order with no work', ACT_CODES.NO_WORK);
      }

      const defects = await tx.vehicleDefect.findMany({
        where: { actId },
        select: { section: true, zone: true, kind: true, note: true },
      });

      // Sections shown = sections the work touches, plus any section a defect was actually recorded
      // in. Otherwise a defect could land in a section the document never renders.
      const sections = [
        ...new Set<InspectionSection>([
          ...items.flatMap((i) => i.service.inspectionSections),
          ...defects.map((d) => d.section),
        ]),
      ].sort();

      // Комплекс: component rows sharing one bundleGroupId collapse into a single act line — the
      // client sees «Комплекс … = Σ», not each component. Non-bundle rows (bundleGroupId=null) pass
      // through as-is. This is a DISPLAY-only collapse: `items` (raw, ungrouped) still feeds
      // `itemsFingerprint` below, so staleness detection is untouched by how the act renders.
      const grouped: Array<{ serviceName: string; price: Prisma.Decimal; qty: number }> = [];
      const groupIndex = new Map<string, number>(); // bundleGroupId -> index in grouped
      for (const i of items) {
        if (i.bundleGroupId) {
          const at = groupIndex.get(i.bundleGroupId);
          const subtotal = i.price.mul(i.qty);
          if (at === undefined) {
            groupIndex.set(i.bundleGroupId, grouped.length);
            grouped.push({ serviceName: i.bundleName ?? 'Комплекс', price: subtotal, qty: 1 });
          } else {
            grouped[at].price = grouped[at].price.add(subtotal);
          }
        } else {
          grouped.push({ serviceName: i.service.name, price: i.price, qty: i.qty });
        }
      }
      const lines = grouped.map((g, position) => ({ ...g, position }));

      const hash = contentHash({
        orderId: draft.orderId,
        kind: draft.kind,
        version: draft.version,
        sections,
        lines,
        defects,
        discountAmount: order.discountAmount,
      });

      await tx.acceptanceActLine.createMany({ data: lines.map((l) => ({ ...l, actId })) });

      const finalized = await tx.acceptanceAct.update({
        where: { id: actId },
        data: {
          sections,
          contentHash: hash,
          itemsFingerprint: itemsFingerprint(items, order.discountAmount),
          finalizedAt: new Date(),
          shareToken: randomBytes(32).toString('base64url'),
        },
        select: ACT_FIELDS,
      });

      await this.audit.record(
        {
          orgId,
          userId: viewer.userId,
          action: 'ACT_FINALIZED',
          entityType: 'AcceptanceAct',
          entityId: actId,
          metadata: { kind: draft.kind, version: draft.version, contentHash: hash, lines: lines.length },
        },
        tx,
      );
      return finalized;
    });
    return act;
  }

  /** The client signed the paper and we photographed it. Both facts land together or neither does. */
  async sign(orgId: string, actId: string, signatureMediaId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const act = await this.loadFinalizedForOutcome(tx, orgId, actId, viewer);
      if (act.signedAt) throw badRequestWithCode('Act is already signed', ACT_CODES.ALREADY_SIGNED);
      if (act.clientRefused) {
        throw badRequestWithCode('Client refused this act; it cannot be signed', ACT_CODES.CLIENT_REFUSED);
      }

      // The photo of the signature must belong to this act's order — otherwise the act would point
      // at evidence from someone else's car.
      const media = await tx.photo.findFirst({
        where: { id: signatureMediaId, orgId, orderId: act.orderId },
        select: { id: true },
      });
      if (!media) throw notFoundWithCode('Signature media not found on this order', ACT_CODES.SIGNATURE_MEDIA_NOT_FOUND);

      const signed = await tx.acceptanceAct.update({
        where: { id: actId },
        data: { signedAt: new Date(), signatureMediaId },
        select: ACT_FIELDS,
      });
      await this.audit.record(
        { orgId, userId: viewer.userId, action: 'ACT_SIGNED', entityType: 'AcceptanceAct', entityId: actId },
        tx,
      );
      return signed;
    });
  }


  async refuse(orgId: string, actId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const act = await this.loadFinalizedForOutcome(tx, orgId, actId, viewer);
      if (act.signedAt) throw badRequestWithCode('Act is already signed', ACT_CODES.ALREADY_SIGNED);
      if (act.clientRefused) return act;

      const refused = await tx.acceptanceAct.update({
        where: { id: actId },
        data: { clientRefused: true, refusedAt: new Date() },
        select: ACT_FIELDS,
      });
      await this.audit.record(
        { orgId, userId: viewer.userId, action: 'ACT_REFUSED', entityType: 'AcceptanceAct', entityId: actId },
        tx,
      );
      return refused;
    });
  }

  async markSent(orgId: string, actId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const act = await this.loadFinalizedForOutcome(tx, orgId, actId, viewer);
      if (act.sentAt) return act;
      return tx.acceptanceAct.update({ where: { id: actId }, data: { sentAt: new Date() }, select: ACT_FIELDS });
    });
  }

  async revokeShare(orgId: string, actId: string, viewer: Viewer) {
    return this.prisma.$transaction(async (tx) => {
      const act = await tx.acceptanceAct.findFirst({ where: { id: actId, orgId }, select: { id: true, shareRevokedAt: true } });
      if (!act) throw notFoundWithCode('Act not found', ACT_CODES.ACT_NOT_FOUND);
      if (act.shareRevokedAt) return { ok: true };
      await tx.acceptanceAct.update({ where: { id: actId }, data: { shareRevokedAt: new Date() } });
      await this.audit.record(
        { orgId, userId: viewer.userId, action: 'ACT_SHARE_REVOKED', entityType: 'AcceptanceAct', entityId: actId },
        tx,
      );
      return { ok: true };
    });
  }

  async listForOrder(orgId: string, orderId: string, viewer: Viewer) {
    await this.assertOrderVisible(this.prisma, orgId, orderId, viewer);
    const acts = await this.prisma.acceptanceAct.findMany({
      where: { orgId, orderId },
      orderBy: { version: 'asc' },
      select: { ...ACT_FIELDS, lines: { orderBy: { position: 'asc' }, select: LINE_FIELDS }, defects: { select: DEFECT_FIELDS } },
    });
    const consent = await this.consentState(this.prisma, orgId, orderId);
    return { acts, consentStale: consent.stale, consentActId: consent.act?.id ?? null };
  }

  /**
   * The same question as `consentState`, asked about a page of orders at once, and answered in one
   * query. The list screen exists to show this: an admin should see which cars have outgrown the
   * document their owner signed without opening each one.
   *
   * The composition is not re-read — it is already in the caller's rows, and `itemsFingerprint` is
   * pure. That is the whole reason this can be cheap.
   *
   * It reports a fact, never a policy. Whether a stale act blocks delivery is `assertDeliverable`'s
   * business, and it reads OrgSettings to decide. If this method asked the policy too, the badge
   * would vanish for a tenant with the policy OFF — precisely the tenant whose signed-but-outgrown
   * act nobody is checking.
   */
  async consentSummaryForOrders(
    orgId: string,
    orders: Array<{ id: string; discountAmount: Prisma.Decimal; discountAtDelivery: Prisma.Decimal | null; items: FingerprintItemInput[] }>,
  ): Promise<Map<string, ActConsent>> {
    if (orders.length === 0) return new Map();

    const acts = await this.prisma.acceptanceAct.findMany({
      where: {
        orgId,
        orderId: { in: orders.map((o) => o.id) },
        kind: { in: CONSENT_KINDS },
        finalizedAt: { not: null },
      },
      orderBy: { version: 'desc' },
      select: { orderId: true, itemsFingerprint: true },
    });

    // Sorted by version descending, so the first act seen for an order is its newest consent. An
    // addendum supersedes the intake it amends: the client's last word is the one that counts.
    const newest = new Map<string, string | null>();
    for (const a of acts) if (!newest.has(a.orderId)) newest.set(a.orderId, a.itemsFingerprint);

    return new Map(
      orders.map((o): [string, ActConsent] => {
        if (!newest.has(o.id)) return [o.id, { has: false, stale: false }];
        const agreed = newest.get(o.id);
        // A finalized act always carries a fingerprint. If one ever does not, say "stale" rather than
        // "fine": a silent false negative here is a signature nobody rechecked.
        return [o.id, { has: true, stale: agreed !== itemsFingerprint(o.items, actDiscount(o)) }];
      }),
    );
  }

  /**
   * Whether the latest consent still describes the order as it is now. His X-Trail signed two
   * services at 12:00 and grew two more at 14:00 — from that moment the signature covers a document
   * that no longer matches the job.
   */
  private async consentState(db: Prisma.TransactionClient | PrismaService, orgId: string, orderId: string) {
    const order = await db.order.findFirst({ where: { id: orderId, orgId }, select: { discountAmount: true, discountAtDelivery: true } });
    if (!order) throw notFoundWithCode('Order not found', ACT_CODES.ORDER_NOT_FOUND);
    const items = await db.orderItem.findMany({ where: { orderId }, select: { serviceId: true, price: true, qty: true } });
    const current = itemsFingerprint(items, actDiscount(order));

    const act = await db.acceptanceAct.findFirst({
      where: { orgId, orderId, kind: { in: CONSENT_KINDS }, finalizedAt: { not: null } },
      orderBy: { version: 'desc' },
      select: { id: true, itemsFingerprint: true },
    });
    // No consent act at all is "absent", not "stale". The delivery gate distinguishes the two.
    return { current, act, stale: act !== null && act.itemsFingerprint !== current };
  }


  async assertDeliverable(tx: Prisma.TransactionClient, orgId: string, orderId: string): Promise<void> {
    const order = await tx.order.findFirst({ where: { id: orderId, orgId }, select: { discountAmount: true } });
    if (!order) throw notFoundWithCode('Order not found', ACT_CODES.ORDER_NOT_FOUND);
    const items = await tx.orderItem.findMany({
      where: { orderId },
      select: { serviceId: true, price: true, qty: true, service: { select: { requiresDeliveryAct: true } } },
    });

    // The hand-back requirement is an axis of its own, not a sub-clause of the intake policy. The flag
    // lives on the SERVICE — a tenant who sets it has asked for it explicitly — while the policy below
    // only decides when an INTAKE act is due. Gating this on the policy would silently ignore the flag.
    // It defaults to false, so no existing order changes behaviour.
    if (items.some((i) => i.service.requiresDeliveryAct)) {
      const handback = await tx.acceptanceAct.findFirst({
        where: { orgId, orderId, kind: 'HANDBACK', finalizedAt: { not: null } },
        select: { id: true },
      });
      if (!handback) {
        throw badRequestWithCode('This work requires a hand-back act before delivery', ACT_CODES.HANDBACK_REQUIRED);
      }
    }

    const settings = await tx.orgSettings.findUnique({
      where: { orgId },
      select: { acceptanceActPolicy: true, acceptanceActMinAmount: true },
    });
    const policy = settings?.acceptanceActPolicy ?? 'OFF';
    if (policy === 'OFF') return; // intake acts are off: behave exactly as before they existed

    const { total } = orderTotals(items, order.discountAmount);
    // A CHECK constraint guarantees minAmount is set whenever the policy is ABOVE_AMOUNT.
    const needsConsent = policy === 'ALWAYS' || total.gte(settings!.acceptanceActMinAmount!);
    if (!needsConsent) return;

    const consent = await this.consentState(tx, orgId, orderId);
    if (!consent.act) throw badRequestWithCode('Acceptance act required before delivery', ACT_CODES.CONSENT_REQUIRED);
    if (consent.act.itemsFingerprint !== consent.current) {
      throw badRequestWithCode(
        'The work changed after the client agreed to it. Create an ADDENDUM act before delivery.',
        ACT_CODES.CONSENT_STALE,
      );
    }
  }

  /**
   * The unauthenticated view. This link IS the evidence in the refusal branch, so every read is
   * recorded: «клиенту просто приходит… ссылка на документ с фото и видеофиксацией дефектов».
   */
  /**
   * Тот же документ, что видит клиент, но БЕЗ записи в `AcceptanceActView` — для печати из CRM.
   *
   * Разделение не косметическое (поднято Codex): строка просмотра отвечает на вопрос «получил ли
   * клиент акт», и админ, распечатавший бумагу у себя за стойкой, ответил бы за клиента «да».
   * Улика, которую можно случайно поставить самому себе, перестаёт быть уликой.
   *
   * Права — как у всей работы с актами (`assertOrderVisible`): мастер печатает свой заказ, чужого
   * для него не существует. Ссылка отозвана — печатать всё равно можно: отзыв закрывает доступ
   * КЛИЕНТУ, а студии её же бумага остаётся доступна.
   */
  async printableView(orgId: string, actId: string, viewer: Viewer) {
    const act = await this.prisma.acceptanceAct.findFirst({
      where: { id: actId, orgId, finalizedAt: { not: null } },
      select: { orderId: true },
    });
    if (!act) throw notFoundWithCode('Not Found', ACT_CODES.ACT_NOT_FOUND);
    await this.assertOrderVisible(this.prisma, orgId, act.orderId, viewer);
    return this.buildView({ id: actId, orgId, finalizedAt: { not: null } });
  }

  async publicView(token: string, ip: string, userAgent: string | null) {
    // A revoked or unfinalized act is indistinguishable from a wrong token: never confirm that a
    // token once existed.
    const view = await this.buildView({ shareToken: token, finalizedAt: { not: null }, shareRevokedAt: null });

    // Upsert, not insert: one row per distinct viewer. See the model comment — an unauthenticated
    // endpoint that appends a row per request is a write-amplification vector once a token leaks.
    const ipHash = hashIp(ip, view.orgId);
    await this.prisma.acceptanceActView.upsert({
      where: { actId_ipHash: { actId: view.actId, ipHash } },
      create: { actId: view.actId, ipHash, userAgent: userAgent?.slice(0, 500) ?? null },
      update: { lastViewedAt: new Date(), viewCount: { increment: 1 } },
    });

    const { actId: _actId, orgId: _orgId, ...page } = view;
    return page;
  }

  /**
   * Один документ — две двери: клиентская (по токену, с уликой) и студийная (по id, для печати).
   * Собирается он здесь, ровно один раз: вторая копия этой выборки означала бы, что распечатка и
   * страница клиента однажды покажут разное, при том что под ними одна контрольная сумма.
   *
   * `actId`/`orgId` возвращаются наружу этого метода и снимаются вызывающим: они нужны публичной
   * ветке для записи улики, а на странице им делать нечего — внутренние id не уходят по bearer-ссылке.
   */
  private async buildView(where: Prisma.AcceptanceActWhereInput) {
    const act = await this.prisma.acceptanceAct.findFirst({
      where,
      select: {
        id: true,
        orgId: true,
        kind: true,
        version: true,
        sections: true,
        contentHash: true,
        finalizedAt: true,
        signedAt: true,
        clientRefused: true,
        refusedAt: true,
        lines: { orderBy: { position: 'asc' }, select: LINE_FIELDS },
        defects: { select: { ...DEFECT_FIELDS, media: { select: { id: true, mime: true } } } },
        media: { select: { id: true, mime: true } },
        order: {
          select: {
            discountAmount: true,
            discountAtDelivery: true,
            // The client's name identifies the document; the phone is not needed to read it, and a
            // bearer link that leaks a phone number is a worse trade than one that does not.
            client: { select: { name: true } },
            vehicle: { select: { make: true, model: true, plate: true } },
          },
        },
      },
    });
    if (!act) throw notFoundWithCode('Not Found', ACT_CODES.ACT_NOT_FOUND);

    // Presign FIRST. The view row is our record that the client received the evidence, and a storage
    // failure means he received nothing — logging before this would write "он получил" against a page
    // that then 500s in his face.
    const withLinks = async (m: { id: string; mime: string }) => {
      const { id: _id, ...rest } = m;
      return { ...rest, ...(await this.photos.linkForRender(act.orgId, m.id)) };
    };
    const { id: actId, orgId, order, media, defects, lines, ...rest } = act;

    return {
      // Снимаются вызывающим: публичной ветке они нужны для записи улики, странице — нет.
      actId,
      orgId,
      ...rest,
      // Internal ids stay internal. The page never shows them, and the JSON is served on the same
      // unauthenticated route: a bearer link should hand over a document, not a map of our database.
      lines: lines.map(({ position: _p, ...l }) => ({ ...l, price: l.price.toFixed(2) })),
      client: order.client.name,
      vehicle: order.vehicle,
      // Money leaves as a fixed-point string, once, here. A Decimal looks identical in JSON and blows
      // up in the renderer — which is exactly what it did.
      discountAmount: actDiscount(order).toFixed(2),
      media: await Promise.all(media.map(withLinks)),
      defects: await Promise.all(
        defects.map(async ({ id: _dId, ...d }) => ({ ...d, media: await Promise.all(d.media.map(withLinks)) })),
      ),
    };
  }

  // --- helpers ---------------------------------------------------------------------------------

  /** `SELECT ... FOR UPDATE` on the order — the same row `appendItems()` and `deliver()` lock. */
  private async lockOrder(tx: Prisma.TransactionClient, orgId: string, orderId: string, viewer: Viewer) {
    await this.assertOrderVisible(tx, orgId, orderId, viewer);
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR UPDATE`;
    if (locked.length === 0) throw notFoundWithCode('Order not found', ACT_CODES.ORDER_NOT_FOUND);
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { id: true, status: true, branchId: true, vehicleId: true, discountAmount: true },
    });
    return order;
  }

  /** A master works on their own car and nobody else's — the same predicate orders and photos use. */
  private async assertOrderVisible(
    db: Prisma.TransactionClient | PrismaService,
    orgId: string,
    orderId: string,
    viewer: Viewer,
  ) {
    const order = await db.order.findFirst({ where: { id: orderId, orgId, ...orderScopeFor(viewer) }, select: { id: true } });
    if (!order) throw notFoundWithCode('Order not found', ACT_CODES.ORDER_NOT_FOUND);
  }

  /**
   * Take the order lock BEFORE deciding the act is still a draft, and re-read `finalizedAt` under it.
   *
   * Without the lock this is a read-then-write race against `finalize()`: finalize locks the order,
   * reads the defects and hashes them, but has not committed — so a concurrent addDefect() still sees
   * `finalizedAt IS NULL`, inserts, and commits. The act then renders a defect its contentHash never
   * covered, which is precisely the failure the hash exists to make impossible. Same lock, same order
   * as finalize()/appendItems()/deliver(), so there is no new deadlock edge.
   */
  private async loadDraft(tx: Prisma.TransactionClient, orgId: string, actId: string, viewer: Viewer) {
    const found = await tx.acceptanceAct.findFirst({ where: { id: actId, orgId }, select: { orderId: true } });
    if (!found) throw notFoundWithCode('Act not found', ACT_CODES.ACT_NOT_FOUND);
    await this.lockOrder(tx, orgId, found.orderId, viewer);

    const act = await tx.acceptanceAct.findFirstOrThrow({
      where: { id: actId, orgId },
      select: { id: true, orderId: true, finalizedAt: true },
    });
    if (act.finalizedAt) {
      throw badRequestWithCode('Act is finalized: its content is immutable', ACT_CODES.FINALIZED_IMMUTABLE);
    }
    return act;
  }

  private async loadFinalizedForOutcome(tx: Prisma.TransactionClient, orgId: string, actId: string, viewer: Viewer) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM acceptance_acts WHERE id = ${actId} AND org_id = ${orgId} FOR UPDATE`;
    if (rows.length === 0) throw notFoundWithCode('Act not found', ACT_CODES.ACT_NOT_FOUND);
    const act = await tx.acceptanceAct.findUniqueOrThrow({ where: { id: actId }, select: ACT_FIELDS });
    await this.assertOrderVisible(tx, orgId, act.orderId, viewer);
    if (!act.finalizedAt) {
      throw badRequestWithCode('Finalize the act before recording an outcome', ACT_CODES.FINALIZE_BEFORE_OUTCOME);
    }
    return act;
  }
}

/** Salted per tenant: enough to prove "the same viewer came back", not enough to reverse an IP. */
function hashIp(ip: string, orgId: string): string {
  return createHash('sha256').update(`${orgId}:${ip}`, 'utf8').digest('hex');
}

const ACT_FIELDS = {
  id: true,
  orderId: true,
  kind: true,
  version: true,
  sections: true,
  contentHash: true,
  finalizedAt: true,
  signedAt: true,
  signatureMediaId: true,
  clientRefused: true,
  refusedAt: true,
  sentAt: true,
  shareToken: true,
  shareRevokedAt: true,
  createdBy: true,
  createdAt: true,
} as const;

const LINE_FIELDS = { serviceName: true, price: true, qty: true, position: true } as const;
const DEFECT_FIELDS = { id: true, section: true, zone: true, kind: true, note: true } as const;
