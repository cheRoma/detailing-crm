import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { peakOverlapAt } from '../bookings/availability';
import {
  bookingsCount,
  futureSlotHoldingWhere,
  lockAllKindPools,
  postLockKey,
  postsCount,
} from '../bookings/booking-rules';
import { dateTime } from '../common/studio-time';
import { BranchesService } from '../branches/branches.service';
import { CreatePostDto, UpdatePostDto } from './dto/post.dto';
import { conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { POST_CODES } from './post-error-codes';

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
  ) {}

  async list(orgId: string, branchId?: string) {
    await this.branches.assertQueryAllowed(orgId, branchId);
    return this.prisma.post.findMany({
      where: { orgId, ...(branchId ? { branchId } : {}) },
      orderBy: { name: 'asc' },
    });
  }

  /** A post is the primary carrier of location: bookings inherit their branch from it. */
  async create(orgId: string, dto: CreatePostDto) {
    const branchId = await this.branches.resolveForWrite(orgId, dto.branchId);
    return this.prisma.post.create({
      data: { name: dto.name, orgId, branchId, ...(dto.kind ? { kind: dto.kind } : {}) },
    });
  }

  /**
   * A post's `kind` and `active` are not labels: they are the pool capacity every booking check counts
   * against, and the type every booking pinned to this post was validated for (#93). So a change to
   * either is refused while it would strand bookings that still hold a slot:
   *   · kind change or deactivation, with future slot-holding bookings PINNED to this post — they
   *     would sit on a wrong-type or dead post;
   *   · the post leaving its pool (deactivation or kind change) when the pool WITHOUT it is smaller than
   *     the peak simultaneous occupancy of future slot-holding bookings of that kind — the pool would be
   *     overbooked after the fact: bookings the capacity check already let in would have no post, and
   *     every reschedule inside the peak would start failing with 409. Peak, not an overlap count, as
   *     everywhere capacity is compared (`peakOverlap`): back-to-back bookings share no instant. The
   *     LAST post of a kind is the special case of a pool dropping to 0 and keeps its own wording.
   * Renames and no-op PATCHes never reach the check.
   *
   * Check and write run in one transaction under the same advisory locks the booking paths take (this
   * post, then both pools in `POST_KINDS` order), so a booking can't slip in between the count and the
   * write.
   */
  async update(orgId: string, id: string, dto: UpdatePostDto) {
    const found = await this.prisma.post.findFirst({ where: { id, orgId } });
    if (!found) throw notFoundWithCode('Not Found', POST_CODES.NOT_FOUND);

    // Only the pool fields this request CHANGES relative to what it saw are written; an echoed unchanged
    // `kind`/`active` is dropped. `found` is read without a lock, so writing such a value back — on a
    // rename, or next to the one field that does change — would undo a guarded pool change another
    // request committed in the meantime, past the locks and the booking checks below (Codex P2, #148).
    const data: UpdatePostDto = { ...dto };
    if (data.kind === found.kind) delete data.kind;
    if (data.active === found.active) delete data.active;

    const touchesPool = data.kind !== undefined || data.active !== undefined;
    if (!touchesPool) return this.prisma.post.update({ where: { id }, data });

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${postLockKey(orgId, id)}))`;
      await lockAllKindPools(tx, orgId);

      // Re-read under the locks: the decision below is about the post as it is now, not as it was.
      const post = await tx.post.findFirst({ where: { id, orgId } });
      if (!post) throw notFoundWithCode('Not Found', POST_CODES.NOT_FOUND);
      const kindChanges = data.kind !== undefined && data.kind !== post.kind;
      const deactivates = data.active === false && post.active;
      const now = new Date();
      const future = futureSlotHoldingWhere(now);

      if (kindChanges || deactivates) {
        const pinned = await tx.booking.count({ where: { orgId, postId: id, ...future } });
        if (pinned > 0) {
          throw conflictWithCode(
            `Нельзя ${kindChanges ? 'сменить тип поста' : 'отключить пост'} «${post.name}»: на нём впереди ` +
              `${bookingsCount(pinned)}. Перенесите их на другой пост или отмените, затем повторите.`,
            POST_CODES.PINNED_BOOKINGS,
          );
        }
      }

      // Leaving the pool only matters for a post that is in it now. The pool may shrink only down to
      // what the future already occupies at its busiest instant.
      if (post.active && (kindChanges || deactivates)) {
        const capacityAfter = await tx.post.count({
          where: { orgId, active: true, kind: post.kind, id: { not: id } },
        });
        const ahead = await tx.booking.findMany({
          where: { orgId, kind: post.kind, ...future },
          select: { startsAt: true, endsAt: true },
        });
        const pool = post.kind === 'WASH' ? 'мойки' : 'детейлинга';
        if (capacityAfter === 0 && ahead.length > 0) {
          throw conflictWithCode(
            `«${post.name}» — последний активный пост ${pool}, а впереди ${bookingsCount(ahead.length)} этого ` +
              `типа: без него им не останется места. Сначала включите или добавьте другой пост ${pool}, ` +
              `либо перенесите или отмените эти записи.`,
            POST_CODES.LAST_ACTIVE_POST,
          );
        }
        // Fewer bookings than posts left can't overbook the pool whatever their times — skip the sweep.
        if (ahead.length > capacityAfter) {
          const timed = ahead.filter((b): b is { startsAt: Date; endsAt: Date } => !!b.startsAt && !!b.endsAt);
          const until = timed.reduce((max, b) => (b.endsAt > max ? b.endsAt : max), now);
          const { peak, at } = peakOverlapAt(timed, now, until);
          if (peak > capacityAfter && at) {
            const org = await tx.org.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } });
            throw conflictWithCode(
              `Нельзя ${kindChanges ? 'сменить тип поста' : 'отключить пост'} «${post.name}»: ` +
                `${dateTime(at, org.timezone)} одновременно стоят ${bookingsCount(peak)} ${pool}, а без него ` +
                `останется ${postsCount(capacityAfter)} ${pool}. Перенесите часть этих записей на другое время ` +
                `или отмените, либо сначала включите или добавьте другой пост ${pool}.`,
              POST_CODES.POOL_BELOW_PEAK,
            );
          }
        }
      }

      return tx.post.update({ where: { id }, data });
    });
  }
}
