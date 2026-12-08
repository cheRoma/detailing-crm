import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { vehicleTitle } from '../vehicles/vehicle-title';
import { dateTime, hhmm } from './dialog-format';
import { TelegramService } from './telegram.service';

type ReminderKind = 'HOUR_2' | 'DAY_BEFORE';

/**
 * Scheduled Telegram reminders for upcoming bookings. A cron sweeps every 10 minutes; each (kind,
 * booking) is claimed via a unique insert into `TelegramNotification` BEFORE the message is sent, so
 * a re-run (or a restart mid-sweep) can never double-remind. No BullMQ — the dedup ledger is enough.
 */
@Injectable()
export class TelegramRemindersService {
  private readonly logger = new Logger(TelegramRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  // Gated on the bot being live: a token-less deployment must not claim (and thereby permanently
  // suppress) reminders it could never deliver.
  @Cron(CronExpression.EVERY_10_MINUTES)
  async tick(): Promise<void> {
    if (!this.telegram.enabled) return;
    try {
      await this.sendDueReminders();
    } catch (e) {
      this.logger.warn(`reminder sweep failed: ${(e as Error).message}`);
    }
  }

  /**
   * Send the reminders due at `now`. HOUR_2 covers bookings in the next 2h; DAY_BEFORE the 2h–24h band
   * (so a booking under 2h away gets only the closer reminder, never both at once). `now` is injectable
   * for tests.
   */
  async sendDueReminders(now: Date = new Date()): Promise<void> {
    const in2h = new Date(now.getTime() + 2 * 3600_000);
    const in24h = new Date(now.getTime() + 24 * 3600_000);
    // Half-open at the 2h boundary: a booking exactly 2h away is HOUR_2 only, never both.
    await this.remindWindow('HOUR_2', { gte: now, lte: in2h });
    await this.remindWindow('DAY_BEFORE', { gt: in2h, lte: in24h });
  }

  private async remindWindow(kind: ReminderKind, startsAt: Prisma.DateTimeFilter): Promise<void> {
    const bookings = await this.prisma.booking.findMany({
      where: { status: 'CONFIRMED', startsAt, client: { tgChatId: { not: null } } },
      select: { id: true, orgId: true, clientId: true, startsAt: true, client: { select: { tgChatId: true } } },
    });
    // The window itself is an absolute band around `now`, so it needs no zone. Only the WORDS do — and
    // those are cut per booking below, from the booking's own org.
    for (const b of bookings) {
      if (!b.startsAt || !b.clientId || !b.client?.tgChatId) continue;
      // Claim atomically BEFORE sending. The claim identity is the reminder AS SENT — (kind, booking,
      // time, client) — so a concurrent reschedule/reassignment (which changes time or client) writes
      // under a different key and this stale claim can't suppress the new one. A P2002 means another
      // sweep already holds/sent this exact reminder, so two workers can't both deliver. (A crash
      // between claim and send leaves an unsent claim — an acceptably rare miss for a best-effort
      // reminder.)
      try {
        await this.prisma.telegramNotification.create({
          data: { orgId: b.orgId, kind, bookingId: b.id, startsAt: b.startsAt, clientId: b.clientId },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        this.logger.warn(`reminder claim failed for ${b.id}/${kind}: ${(e as Error).message}`);
        continue;
      }
      const release = () =>
        this.prisma.telegramNotification
          .deleteMany({ where: { kind, bookingId: b.id, startsAt: b.startsAt!, clientId: b.clientId! } })
          .catch((e) => this.logger.warn(`reminder claim release failed for ${b.id}/${kind}: ${(e as Error).message}`));

      // Re-read right before sending: the findMany snapshot may be stale (an admin could have
      // rescheduled, cancelled, or reassigned since). The re-read takes the booking's FOR UPDATE lock
      // in a short transaction so it also WAITS for an in-flight edit to commit (bookings.update /
      // changeStatus lock the same row) before reading — then releases the lock BEFORE the network
      // send, since holding a DB lock across a Telegram call is not acceptable. If the booking no
      // longer matches the claimed (time, client, still-confirmed) identity, drop the claim and skip
      // so we never deliver an obsolete reminder, least of all to a client it was moved away from.
      const cur = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${b.id} FOR UPDATE`;
        return tx.booking.findUnique({
          where: { id: b.id },
          select: {
            status: true,
            startsAt: true,
            clientId: true,
            org: { select: { timezone: true } },
            client: { select: { tgChatId: true } },
            vehicle: { select: { make: true, model: true } },
          },
        });
      });
      const stillValid =
        cur?.status === 'CONFIRMED' &&
        cur.startsAt?.getTime() === b.startsAt.getTime() &&
        cur.clientId === b.clientId &&
        !!cur.client?.tgChatId;
      if (!stillValid || !cur?.client?.tgChatId) {
        await release();
        continue;
      }

      // Everything below reads from the LOCKED reread `cur`, not the possibly-stale findMany snapshot.
      const car = cur.vehicle ? `, ${vehicleTitle(cur.vehicle)}` : '';
      // The studio's clock, not Moscow's: the client booked an hour they read off a keyboard drawn in
      // the org's zone, so a reminder in another zone names an hour they never chose.
      const tz = cur.org.timezone;
      const text =
        kind === 'HOUR_2'
          ? `🔔 Напоминание: скоро, в ${hhmm(b.startsAt, tz)}, у вас запись${car}. Ждём вас!`
          : `🔔 Напоминание: ${dateTime(b.startsAt, tz)} у вас запись${car}.`;
      const delivered = await this.telegram.sendTo(cur.client.tgChatId, text);
      // Transient failure must not permanently suppress a reminder that never went out — release so a
      // later sweep retries.
      if (!delivered) await release();
    }
  }
}
