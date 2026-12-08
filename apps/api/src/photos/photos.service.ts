import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OBJECT_STORAGE, ObjectStorage, StorageObject } from '../storage/storage.interface';
import { sniffMediaMime } from './media-sniff';
import { masterOrderScope, orderScopeFor } from '../orders/order-access';
import { badRequestWithCode, notFoundWithCode } from '../common/coded-exception';
import { PHOTO_CODES } from './photo-error-codes';

/** Pagination cursor for `pruneExpired`: the last row processed, ordered by `(retainUntil, id)`. */
export interface PruneCursor {
  retainUntil: Date;
  id: string;
}

export interface PruneResult {
  /** Rows the batch looked at, whether or not they were actually deleted. */
  scanned: number;
  /** Rows actually removed. Can be less than `scanned` — see `pruneExpired`. */
  deleted: number;
  /** Pass this back in to continue past this batch. Undefined only when nothing was scanned. */
  cursor?: PruneCursor;
}

export interface OrphanSweepResult {
  /** Objects looked at in this page, of any shape and any age. */
  scanned: number;
  /** Objects actually removed: known shape, past the grace period, no row in `photos`. */
  deleted: number;
  /** Objects skipped outright because their key was not one of the known photo shapes (orders, staff, stock). */
  skippedForeign: number;
  /** Pass this back in to continue past this page; undefined means the bucket listing is exhausted. */
  continuationToken?: string;
}

export interface UploadedMedia {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // a modern phone photo, with room to spare
/** A walk-around clip of a car. Multer buffers in memory, so this is the ceiling on both. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = MAX_VIDEO_BYTES;

/**
 * SigV4 refuses a presigned URL valid for more than 7 days — a 30-day link is not "long", it is an
 * error thrown at signing time. Keep well under it: the link is a bearer token for personal data
 * (someone else's car and its plate) once it is pasted into a messenger.
 */
const SIGV4_MAX_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_LINK_TTL_SECONDS = 24 * 60 * 60;

export function linkTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PHOTO_LINK_TTL_SECONDS;
  if (raw === undefined) return DEFAULT_LINK_TTL_SECONDS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 60 || n > SIGV4_MAX_TTL_SECONDS) {
    console.error(`Invalid PHOTO_LINK_TTL_SECONDS=${raw}, falling back to ${DEFAULT_LINK_TTL_SECONDS}`);
    return DEFAULT_LINK_TTL_SECONDS;
  }
  return n;
}

/** Months added after the last warranty expires, so a claim filed on the last day still has proof. */
export function retentionMarginMonths(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PHOTO_RETENTION_MARGIN_MONTHS;
  if (raw === undefined) return 6;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 120) {
    // A typo must not silently change how long we keep personal data.
    console.error(`Invalid PHOTO_RETENTION_MARGIN_MONTHS=${raw}, falling back to 6`);
    return 6;
  }
  return n;
}

const PHOTO_FIELDS = { id: true, mime: true, bytes: true, takenAt: true, takenBy: true, retainUntil: true } as const;

/**
 * The three shapes `store()`/`attachAvatar()`/`attachMaterialPhoto()` ever write:
 * `<orgId>/orders/<orderId>/<uuid>`, `<orgId>/staff/<userId>/<uuid>` and
 * `<orgId>/stock/<materialId>/<uuid>` — exactly four `/`-separated segments, the second literally
 * `orders`, `staff` or `stock`. The same bucket also holds the Mini App storefront's `showcase/...` images
 * (`SHOWCASE_KEY_RE` in `public-showcase.controller.ts`), which have no row in `photos` by design —
 * the orphan sweep must never treat "no row" as "orphan" for a key shape it does not recognise at all.
 */
const KNOWN_PHOTO_KEY_RE = /^[^/]+\/(?:orders|staff|stock)\/[^/]+\/[^/]+$/;

/**
 * Grace period before an unreferenced object of a known shape is even considered: `put` lands before
 * the row's transaction commits (ADR-001), so an object created moments ago may simply be mid-upload,
 * not orphaned.
 */
const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class PhotosService {
  private readonly logger = new Logger(PhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async attachToOrder(
    orgId: string,
    orderId: string,
    viewer: { role: string; userId: string },
    file: { buffer: Buffer; mimetype: string; size: number },
  ) {
    return this.store(orgId, orderId, viewer, file, {});
  }

  /**
   * Evidence attached to the act as a whole. Only while the act is a draft: after `finalizedAt` the
   * media set is part of the frozen content, and a photo appearing later would change what the
   * client signed without changing its hash.
   */
  async attachToAct(orgId: string, actId: string, viewer: { role: string; userId: string }, file: UploadedMedia) {
    const act = await this.prisma.acceptanceAct.findFirst({
      where: { id: actId, orgId },
      select: { orderId: true, finalizedAt: true },
    });
    if (!act) throw notFoundWithCode('Act not found', PHOTO_CODES.ACT_NOT_FOUND);
    if (act.finalizedAt) throw badRequestWithCode(
      'Act is finalized: its media set is immutable',
      PHOTO_CODES.ACT_FINALIZED,
    );
    return this.store(orgId, act.orderId, viewer, file, { actId });
  }

  async attachToDefect(orgId: string, defectId: string, viewer: { role: string; userId: string }, file: UploadedMedia) {
    const defect = await this.prisma.vehicleDefect.findFirst({
      where: { id: defectId, act: { orgId } },
      select: { act: { select: { orderId: true, finalizedAt: true } } },
    });
    if (!defect) throw notFoundWithCode('Defect not found', PHOTO_CODES.DEFECT_NOT_FOUND);
    if (defect.act.finalizedAt) throw badRequestWithCode(
      'Act is finalized: its media set is immutable',
      PHOTO_CODES.ACT_FINALIZED,
    );
    return this.store(orgId, defect.act.orderId, viewer, file, { defectId });
  }

  private async store(
    orgId: string,
    orderId: string,
    viewer: { role: string; userId: string },
    file: UploadedMedia,
    target: { actId?: string; defectId?: string },
  ) {
    // Trust the bytes, not the declared Content-Type.
    const sniffed = sniffMediaMime(file.buffer);
    if (!sniffed) throw badRequestWithCode('File is not a supported image or video', PHOTO_CODES.UNSUPPORTED_MEDIA);
    const { mime, kind } = sniffed;
    const limit = kind === 'VIDEO' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    if (file.size > limit) {
      throw badRequestWithCode(
        `${kind === 'VIDEO' ? 'Video' : 'Image'} is larger than ${limit / 1024 / 1024} MB`,
        PHOTO_CODES.TOO_LARGE,
      );
    }

    // A master may photograph the car they are working on — and only that one. Same predicate the
    // order endpoints use, so evidence cannot be attached to a colleague's job.
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, orgId, ...orderScopeFor(viewer) },
      select: { id: true },
    });
    if (!order) throw notFoundWithCode('Order not found', PHOTO_CODES.ORDER_NOT_FOUND);

    // orgId prefixes the key so one tenant's bucket listing can never enumerate another's.
    const key = `${orgId}/orders/${orderId}/${randomUUID()}`;
    // Upload before the row exists: an orphaned object is swept later, whereas a row pointing at a
    // missing object is evidence that silently is not there.
    await this.storage.put(key, file.buffer, mime);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize against deliver(): it stamps retention on the photos it can see. A photo created
        // after that statement would keep retainUntil = NULL, and pruning skips NULLs — kept forever.
        const locked = await tx.$queryRaw<Array<{ status: string; delivered_at: Date | null }>>`
          SELECT status, delivered_at FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR UPDATE`;
        if (locked.length === 0) throw notFoundWithCode('Order not found', PHOTO_CODES.ORDER_NOT_FOUND);

        // Re-check under the lock. `ActsService.finalize()` locks this same order row, so the draft
        // check above could otherwise be stale by the time we insert: the act would freeze its hash
        // and then grow a photo that hash never covered.
        if (target.actId || target.defectId) {
          const act = await tx.acceptanceAct.findFirst({
            where: target.actId ? { id: target.actId } : { defects: { some: { id: target.defectId } } },
            select: { finalizedAt: true },
          });
          if (!act) throw notFoundWithCode('Act not found', PHOTO_CODES.ACT_NOT_FOUND);
          if (act.finalizedAt) throw badRequestWithCode(
            'Act is finalized: its media set is immutable',
            PHOTO_CODES.ACT_FINALIZED,
          );
        }

        // A photo taken at handback lands on an order that is already delivered. It gets its clock now.
        const retainUntil =
          locked[0].status === 'DELIVERED'
            ? await this.computeRetainUntil(tx, orgId, orderId, locked[0].delivered_at ?? new Date())
            : null;

        return await tx.photo.create({
          data: {
            orgId,
            orderId,
            objectKey: key,
            mime,
            bytes: file.size,
            takenBy: viewer.userId,
            retainUntil,
            ...target,
          },
          // objectKey never leaves the server: callers go through /photos/:id/link, where ownership
          // is checked and the signature is applied.
          select: PHOTO_FIELDS,
        });
      });
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined); // best effort; prune cannot see orphans
      throw e;
    }
  }

  /**
   * Аватарка сотрудника.
   *
   * Путь намеренно КОРОТКИЙ, а не тот, которым идут фото заказа. Там ретенция, заморозка актов и
   * блокировка строки заказа — здесь ничего этого нет: аватарка не улика, ей нечего замораживать и
   * не от чего отсчитывать срок хранения.
   *
   * Только изображение: видео в кружке аватара — не аватар, а недоразумение.
   *
   * Прежняя аватарка УДАЛЯЕТСЯ вместе с объектом. Это отличие от медиа акта, где старое трогать
   * нельзя никогда: на аватарку не ссылается ничто, кроме `User.photoId`, ретенция её не подметает
   * (она смотрит на `retainUntil`, а у аватарки его нет), и без удаления каждая смена фото оставляла
   * бы мусор в хранилище навсегда.
   */
  async attachAvatar(orgId: string, userId: string, actorId: string, file: UploadedMedia) {
    return this.replaceSinglePhoto(orgId, actorId, file, {
      notImage: () => badRequestWithCode('An avatar must be an image', PHOTO_CODES.AVATAR_NOT_IMAGE),
      notFound: () => notFoundWithCode('User not found', PHOTO_CODES.USER_NOT_FOUND),
      exists: async () => !!(await this.prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true } })),
      keyPrefix: `${orgId}/staff/${userId}`,
      lock: (tx) => tx.$queryRaw<Array<{ photo_id: string | null }>>`
        SELECT photo_id FROM users WHERE id = ${userId} AND org_id = ${orgId} FOR UPDATE`,
      point: async (tx, photoId) => {
        await tx.user.update({ where: { id: userId }, data: { photoId } });
      },
    });
  }

  /**
   * Фото позиции склада («какая это бутылка»). Тот же короткий путь, что у аватарки, и по той же
   * причине: не улика, ретенции нет, прежнее фото удаляется вместе с объектом — на него ссылается
   * только `Material.photoId`.
   */
  async attachMaterialPhoto(orgId: string, materialId: string, actorId: string, file: UploadedMedia) {
    return this.replaceSinglePhoto(orgId, actorId, file, {
      notImage: () => badRequestWithCode('A shelf item photo must be an image', PHOTO_CODES.NOT_AN_IMAGE),
      notFound: () => notFoundWithCode('Material not found', PHOTO_CODES.MATERIAL_NOT_FOUND),
      exists: async () =>
        !!(await this.prisma.material.findFirst({ where: { id: materialId, orgId }, select: { id: true } })),
      keyPrefix: `${orgId}/stock/${materialId}`,
      lock: (tx) => tx.$queryRaw<Array<{ photo_id: string | null }>>`
        SELECT photo_id FROM materials WHERE id = ${materialId} AND org_id = ${orgId} FOR UPDATE`,
      point: async (tx, photoId) => {
        await tx.material.update({ where: { id: materialId }, data: { photoId } });
      },
    });
  }

  /**
   * One photo per owner row (a staff member, a shelf item), replaced as a whole. The owner differs
   * only in where the object key lives, which row is locked and which column points at the photo.
   */
  private async replaceSinglePhoto(
    orgId: string,
    actorId: string,
    file: UploadedMedia,
    owner: {
      notImage: () => Error;
      notFound: () => Error;
      exists: () => Promise<boolean>;
      /** `<orgId>/<staff|stock>/<ownerId>` — orgId first so one tenant's listing never enumerates another's. */
      keyPrefix: string;
      /** `SELECT photo_id … FOR UPDATE` on the owner row; empty when the row is gone. */
      lock: (tx: Prisma.TransactionClient) => Promise<Array<{ photo_id: string | null }>>;
      point: (tx: Prisma.TransactionClient, photoId: string) => Promise<void>;
    },
  ) {
    const sniffed = sniffMediaMime(file.buffer);
    if (!sniffed) throw badRequestWithCode('File is not a supported image', PHOTO_CODES.UNSUPPORTED_IMAGE);
    if (sniffed.kind !== 'IMAGE') throw owner.notImage();
    if (file.size > MAX_IMAGE_BYTES) {
      throw badRequestWithCode(`Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`, PHOTO_CODES.TOO_LARGE);
    }

    if (!(await owner.exists())) throw owner.notFound();

    const key = `${owner.keyPrefix}/${randomUUID()}`;
    // Кладём объект ДО строки: осиротевший объект потом подметается, а строка, указывающая в пустоту,
    // — это картинка, которой молча нет.
    await this.storage.put(key, file.buffer, sniffed.mime);

    let previousKey: string | null = null;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Строку владельца БЛОКИРУЕМ и прежнее фото читаем ЗДЕСЬ, а не до транзакции. Две
        // одновременные загрузки иначе обе видят «прежнего нет»: одна строка `Photo` остаётся
        // ничьей и не подметается (у неё нет `retainUntil`), а при существующем фото вторая
        // транзакция пытается удалить уже удалённое и падает.
        const locked = await owner.lock(tx);
        if (locked.length === 0) throw owner.notFound();
        const previousId = locked[0].photo_id;

        if (previousId) {
          const prev = await tx.photo.findUnique({ where: { id: previousId }, select: { objectKey: true } });
          previousKey = prev?.objectKey ?? null;
        }
        const photo = await tx.photo.create({
          data: { orgId, objectKey: key, mime: sniffed.mime, bytes: file.size, takenBy: actorId },
          select: PHOTO_FIELDS,
        });
        await owner.point(tx, photo.id);
        if (previousId) await tx.photo.delete({ where: { id: previousId } });
        return photo;
      });
      // Объект прежнего фото — уже после транзакции и без права уронить успех: строки нет, а
      // забытый объект хуже всего лишь тем, что занимает место.
      if (previousKey) await this.storage.delete(previousKey).catch(() => undefined);
      return { photoId: result.id, mime: result.mime, bytes: result.bytes };
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined);
      throw e;
    }
  }

  /** Фото позиции склада видят все роли своей организации: это бутылка, ПДн в нём нет. */
  private async isMaterialPhoto(orgId: string, photoId: string): Promise<boolean> {
    return (await this.prisma.material.count({ where: { orgId, photoId } })) > 0;
  }

  /**
   * Narrowed by the same predicate as `listForOrder`. Until the acceptance act arrived this endpoint
   * was OWNER/ADMIN-only, and both see the whole org, so an orgId check was sufficient. Masters now
   * record defects and must read back their own media — the moment MASTER reaches this method, an
   * un-narrowed lookup becomes a door into a colleague's car. Narrow first, widen the roles second.
   */
  async linkFor(
    orgId: string,
    photoId: string,
    viewer: { role: string; userId: string },
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const where: Prisma.PhotoWhereInput = { id: photoId, orgId };
    // The one exception is a shelf item photo: every role of the org sees it (`isMaterialPhoto`).
    if (!(await this.isMaterialPhoto(orgId, photoId))) {
      // A master's photo always hangs off an order; requiring the relation also denies them the
      // order-less rows outright, which is the conservative reading.
      if (viewer.role === 'MASTER') where.order = { is: masterOrderScope(viewer.userId) };
      // Иное фото БЕЗ заказа — это аватарка сотрудника, а карточка сотрудника принадлежит владельцу.
      // Админ работает с фотографиями машин, и его право на них ничего не говорит про снимки людей.
      if (viewer.role !== 'OWNER') where.orderId = { not: null };
    }

    const photo = await this.prisma.photo.findFirst({ where, select: { objectKey: true } });
    if (!photo) throw notFoundWithCode('Not Found', PHOTO_CODES.NOT_FOUND);
    return this.presign(photo.objectKey);
  }

  /**
   * For the public act view: authorisation already happened by way of the share token, and the act
   * decides which media it renders. No viewer to scope by.
   */
  /**
   * САМИ БАЙТЫ, а не ссылка на них.
   *
   * Подписанная ссылка ведёт на `S3_ENDPOINT` — в проде это `http://minio:9000`, приватное имя
   * docker-сети, которого в браузере не существует (и mixed content на https, даже если бы
   * существовало). `getObject` заведён в интерфейсе ровно для таких случаев — см. его комментарий.
   * Право посмотреть проверяется тем же предикатом, что и у `linkFor`.
   */
  async bytesFor(
    orgId: string,
    photoId: string,
    viewer: { role: string; userId: string },
  ): Promise<{ body: Buffer; contentType: string | null }> {
    const where: Prisma.PhotoWhereInput = { id: photoId, orgId };
    // См. `linkFor`: фото позиции склада видят все; иной снимок без заказа — аватарка, и она
    // OWNER-only. Дверей две, правило одно.
    if (!(await this.isMaterialPhoto(orgId, photoId))) {
      if (viewer.role === 'MASTER') where.order = { is: masterOrderScope(viewer.userId) };
      if (viewer.role !== 'OWNER') where.orderId = { not: null };
    }
    const photo = await this.prisma.photo.findFirst({ where, select: { objectKey: true, mime: true } });
    if (!photo) throw notFoundWithCode('Not Found', PHOTO_CODES.NOT_FOUND);
    const object = await this.storage.getObject(photo.objectKey);
    return { body: object.body, contentType: object.contentType ?? photo.mime };
  }

  async linkForRender(orgId: string, photoId: string): Promise<{ url: string; expiresInSeconds: number }> {
    const photo = await this.prisma.photo.findFirst({ where: { id: photoId, orgId }, select: { objectKey: true } });
    if (!photo) throw notFoundWithCode('Not Found', PHOTO_CODES.NOT_FOUND);
    return this.presign(photo.objectKey);
  }

  private async presign(objectKey: string): Promise<{ url: string; expiresInSeconds: number }> {
    const ttl = linkTtlSeconds();
    return { url: await this.storage.presignGet(objectKey, ttl), expiresInSeconds: ttl };
  }

  async listForOrder(orgId: string, orderId: string, viewer: { role: string; userId: string }) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, orgId, ...orderScopeFor(viewer) },
      select: { id: true },
    });
    if (!order) throw notFoundWithCode('Order not found', PHOTO_CODES.ORDER_NOT_FOUND);
    return this.prisma.photo.findMany({ where: { orgId, orderId }, orderBy: { takenAt: 'asc' }, select: PHOTO_FIELDS });
  }

  /** Keep until the order's longest warranty expires plus a margin; fall back to the org default. */
  private async computeRetainUntil(
    tx: Prisma.TransactionClient,
    orgId: string,
    orderId: string,
    deliveredAt: Date,
  ): Promise<Date> {
    const items = await tx.orderItem.findMany({
      where: { orderId },
      select: { workWarrantyUntil: true, materialWarrantyUntil: true },
    });
    const ends = items
      .flatMap((i) => [i.workWarrantyUntil, i.materialWarrantyUntil])
      .filter((d): d is Date => d !== null);

    const settings = await tx.orgSettings.findUnique({ where: { orgId }, select: { photoRetentionMonths: true } });
    const byPolicy = addMonths(deliveredAt, settings?.photoRetentionMonths ?? 60);
    if (ends.length === 0) return byPolicy;

    // …but his film warranty is also five years, so a flat five years would delete the proof on the
    // very day a claim can still be filed. Keep whichever runs longer.
    const longest = new Date(Math.max(...ends.map((d) => d.getTime())));
    const byWarranty = addMonths(longest, retentionMarginMonths());
    return byWarranty > byPolicy ? byWarranty : byPolicy;
  }

  /**
   * Start the retention clock when the car is handed back. Runs inside the delivery transaction,
   * which holds the order row lock, so an upload racing this either lands before (and is stamped
   * here) or after (and stamps itself, seeing status = DELIVERED).
   */
  async stampRetention(tx: Prisma.TransactionClient, orgId: string, orderId: string, deliveredAt: Date): Promise<void> {
    const retainUntil = await this.computeRetainUntil(tx, orgId, orderId, deliveredAt);
    await tx.photo.updateMany({ where: { orgId, orderId }, data: { retainUntil } });
  }

  /**
   * Sweep expired photos: object first, row second. A row without its object is unreadable anyway.
   *
   * Paginates by a `(retainUntil, id)` cursor rather than an offset, and reports `scanned` separately
   * from `deleted`. The two differ exactly when a row failed to delete — a batch that is entirely
   * undeletable rows still has `scanned > 0`. That distinction is the point: the caller must tell
   * "nothing left due" (`scanned === 0`) from "found some, couldn't remove them" (`scanned > 0,
   * deleted < scanned`) and keep paging past the second case with the returned cursor, or a run would
   * stop on the first bad batch and never reach the healthy photos behind it.
   *
   * A signature photo (`AcceptanceAct.signatureMedia`) is not special-cased: its FK is
   * `ON DELETE SET NULL`, and `acceptance_acts_freeze` deliberately does not guard
   * `signature_media_id` — the act stays signed (`signed_at` untouched), it just loses the photo,
   * exactly as the migration that added the freeze trigger intends.
   *
   * Any single row that still fails to delete (storage or DB error) is logged and skipped: it does
   * not abort the batch, and — since its `retainUntil` is untouched — a later sweep retries it.
   */
  async pruneExpired(now: Date = new Date(), batch = 500, cursor?: PruneCursor): Promise<PruneResult> {
    const due = await this.prisma.photo.findMany({
      where: {
        retainUntil: { not: null, lt: now },
        ...(cursor && {
          OR: [
            { retainUntil: { gt: cursor.retainUntil } },
            { retainUntil: cursor.retainUntil, id: { gt: cursor.id } },
          ],
        }),
      },
      select: { id: true, objectKey: true, retainUntil: true },
      orderBy: [{ retainUntil: 'asc' }, { id: 'asc' }], // deterministic, so the cursor is unambiguous
      take: batch,
    });
    let deleted = 0;
    for (const p of due) {
      try {
        await this.storage.delete(p.objectKey);
        await this.prisma.photo.delete({ where: { id: p.id } });
        deleted++;
      } catch (e) {
        this.logger.warn(`pruneExpired: photo ${p.id} not deleted: ${(e as Error).message}`);
      }
    }
    const last = due[due.length - 1];
    return { scanned: due.length, deleted, cursor: last ? { retainUntil: last.retainUntil!, id: last.id } : cursor };
  }

  /**
   * Sweeps bucket objects that `photos` has no row for — ADR-001's "Известный след: осиротевшие
   * объекты": `store()`/`attachAvatar()` `put` the object BEFORE the row's transaction, so a process
   * killed in between leaves a real object with nothing pointing at it, forever invisible to
   * `pruneExpired` (which walks rows, not the bucket).
   *
   * The mirror image of `pruneExpired`: this one walks the BUCKET looking for rows, one `list` page
   * at a time, and checks that page's keys against `photos.object_key` with a single indexed `IN`
   * query — never the whole table into memory. A key of an unrecognised shape (`showcase/...`, or
   * anything else that might ever land in the same bucket) is left alone outright, before it is ever
   * compared to the DB: "no row" only means "orphan" for the shapes we ourselves write.
   *
   * A single object that fails to delete (storage error) is logged and skipped, exactly like
   * `pruneExpired` — it does not abort the page, and it is simply seen again (and retried) on a
   * later run since nothing here remembers having tried it.
   */
  async sweepOrphans(now: Date = new Date(), continuationToken?: string): Promise<OrphanSweepResult> {
    const page = await this.storage.list('', continuationToken);
    const cutoff = new Date(now.getTime() - ORPHAN_MIN_AGE_MS);

    let skippedForeign = 0;
    const candidates: StorageObject[] = [];
    for (const obj of page.objects) {
      if (!KNOWN_PHOTO_KEY_RE.test(obj.key)) {
        skippedForeign++;
        continue;
      }
      if (obj.lastModified >= cutoff) continue; // still inside the upload-vs-transaction grace window
      candidates.push(obj);
    }

    const existingKeys =
      candidates.length === 0
        ? new Set<string>()
        : new Set(
            (
              await this.prisma.photo.findMany({
                where: { objectKey: { in: candidates.map((c) => c.key) } },
                select: { objectKey: true },
              })
            ).map((p) => p.objectKey),
          );

    let deleted = 0;
    for (const obj of candidates) {
      if (existingKeys.has(obj.key)) continue;
      try {
        await this.storage.delete(obj.key);
        deleted++;
      } catch (e) {
        this.logger.warn(`sweepOrphans: object ${obj.key} not deleted: ${(e as Error).message}`);
      }
    }

    return { scanned: page.objects.length, deleted, skippedForeign, continuationToken: page.continuationToken };
  }
}

/** Whole months, clamped to the last day of a shorter month (31 Jan + 1 → 28 Feb). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
