import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot } from 'grammy';
// Type-only, and it must STAY type-only: `low-stock.ts` is a pure module that imports nothing from
// telegram, so this edge is erased at runtime. Never import MaterialsService — or any other domain
// service — here as a value. Telegram is a SINK: domains import it to send, it never imports them back.
// That is the require cycle splitting TelegramBotGateway out of this file already had to remove once.
import type { LowStockItem } from '../materials/low-stock';
import { PrismaService } from '../prisma/prisma.service';
import { vehicleTitle } from '../vehicles/vehicle-title';
import { TELEGRAM_BOT } from './bot.provider';
import { dateTime } from './dialog-format';
import { newLinkToken } from './link-token';
import { canonicalRuPhone } from '../common/phone';
import type { StudioNotifications } from '../common/studio-notifications';
import { clientsOnPhone, linkedClient, lockOnlinePhone } from '../bookings/booking-contact';

const LINK_TTL_MS = 24 * 60 * 60 * 1000; // onboarding link valid 24h

/**
 * The OUTBOUND half of Telegram: the single place a message leaves, plus the linking that mints and
 * redeems the deep-links. It does not read updates — TelegramBotGateway does, and it is the only thing
 * that talks to the dialog.
 *
 * That split is structural, not stylistic: bookings notify through this service, so if this service
 * reached back to the dialog (which needs bookings) the import graph would close a cycle and Node would
 * evaluate one of the three files half-built. Keeping this side free of both grammY handlers and
 * DialogService is what makes the cycle impossible rather than merely absent.
 *
 * The bot is injected and is `null` without `TELEGRAM_BOT_TOKEN`, so every `notify*`/`sendTo` is a
 * silent no-op in dev and tests — nothing here touches the network.
 */
@Injectable()
export class TelegramService implements StudioNotifications {
  private readonly logger = new Logger(TelegramService.name);
  private readonly botUsername?: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(TELEGRAM_BOT) private readonly bot: Bot | null,
    private readonly config: ConfigService,
  ) {
    this.botUsername = config.get<string>('TELEGRAM_BOT_USERNAME');
  }

  /** Whether a bot exists at all. The reminder sweep skips its whole pass when it does not. */
  get enabled(): boolean {
    return this.bot !== null;
  }

  assertBookingOrg(slug: string): void {
    if (!slug || slug !== this.config.get<string>('TELEGRAM_ORG_SLUG')) throw new NotFoundException('Organization not found');
  }

  /** Only called by the gateway for a user's own contact in their private chat. Telegram supplies an international number. */
  async acceptOwnContact(chatId: string, phone: string, firstName?: string): Promise<void> {
    const slug = this.config.get<string>('TELEGRAM_ORG_SLUG');
    if (!slug || !/^\+?7\d{10}$/.test(phone)) return;
    const target = `+${phone.replace(/^\+/, '')}`;
    await this.prisma.$transaction(async (tx) => {
      const org = await tx.org.findUnique({ where: { slug }, select: { id: true } });
      if (!org) return;
      await lockOnlinePhone(tx, org.id, target);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`telegram-contact:${org.id}:${chatId}`}))`;
      if (await tx.client.findFirst({ where: { orgId: org.id, tgChatId: chatId }, select: { id: true } })) return;
      const matches = await clientsOnPhone(tx, org.id, target, true);
      if (matches.length === 0) {
        // A concurrent staff insert can win the unique phone. Leave that card alone until a fresh verified delivery.
        await tx.client.createMany({
          data: [{ orgId: org.id, phone: target, name: firstName?.trim().slice(0, 100) || 'Клиент Telegram', tgChatId: chatId }],
          skipDuplicates: true,
        });
      } else if (matches.length === 1 && matches[0].tgChatId === null) {
        await tx.client.updateMany({
          where: { orgId: org.id, id: matches[0].id, phone: matches[0].phone, tgChatId: null },
          data: { tgChatId: chatId },
        });
      }
    });
  }

  async bookingContact(slug: string, chatId: string): Promise<{ phone: string | null }> {
    this.assertBookingOrg(slug);
    const org = await this.prisma.org.findUnique({ where: { slug }, select: { id: true } });
    if (!org) throw new NotFoundException('Organization not found');
    const contact = await this.uniqueContact(org.id, chatId);
    return { phone: contact?.phone ?? null };
  }

  private async uniqueContact(orgId: string, chatId: string) {
    const client = await linkedClient(this.prisma, orgId, chatId);
    const digits = canonicalRuPhone(client?.phone);
    if (!client || !digits) return null;
    const phone = `+${digits}`;
    const matches = await clientsOnPhone(this.prisma, orgId, phone);
    if (matches.length !== 1 || matches[0].id !== client.id || matches[0].tgChatId !== chatId) return null;
    return { id: client.id, phone };
  }

  /**
   * Bind a chat to the User a one-time token names. Public so it can be driven directly in tests
   * without a live bot. The token is consumed in the same transaction it is checked, so a link can
   * never be used twice (and a second opener never steals the binding).
   */
  async linkStaffByToken(token: string, chatId: string): Promise<{ name: string } | { error: string }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.telegramLinkToken.findUnique({ where: { token } });
        if (!row) return { error: 'Ссылка недействительна или устарела. Попросите новую у администратора.' };
        // Claim the token atomically: the `usedAt: null` in the WHERE is a compare-and-set, so two
        // simultaneous opens can't both bind — exactly one update matches.
        const claimed = await tx.telegramLinkToken.updateMany({
          where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (claimed.count !== 1) return { error: 'Ссылка недействительна или устарела. Попросите новую у администратора.' };
        const user = await tx.user.findFirst({ where: { id: row.userId, orgId: row.orgId }, select: { id: true, name: true } });
        if (!user) return { error: 'Пользователь не найден.' };
        await tx.user.update({ where: { id: user.id }, data: { tgId: chatId } });
        return { name: user.name };
      });
    } catch (e) {
      this.logger.warn(`linkStaffByToken failed: ${(e as Error).message}`);
      return { error: 'Не удалось привязать. Попробуйте позже.' };
    }
  }

  /**
   * Mint a fresh one-time `t.me` onboarding link for a staff member of this org. Throws if the bot
   * username isn't configured. Prior unused tokens for the user are invalidated so only the newest
   * link works.
   */
  async linkUrlForUser(orgId: string, userId: string): Promise<string> {
    if (!this.botUsername) throw new BadRequestException('Telegram linking is not configured');
    const user = await this.prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found');
    const token = newLinkToken();
    await this.prisma.$transaction(async (tx) => {
      // Serialize minting per user, or two concurrent requests would both retire-then-create and
      // leave two live links — so a stale one could still bind later. The advisory lock makes
      // retirement + creation atomic per user.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tglink:${user.id}`}))`;
      await tx.telegramLinkToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() }, // retire older unused links
      });
      await tx.telegramLinkToken.create({
        data: { orgId, userId: user.id, token, expiresAt: new Date(Date.now() + LINK_TTL_MS) },
      });
    });
    return `https://t.me/${this.botUsername}?start=${token}`;
  }

  /**
   * The only place a message actually leaves. Gated on the bot; a failed send is logged, never thrown.
   * Returns whether it was delivered — the reminder sweep records a reminder only once it truly went
   * out, so a transient failure is retried on the next sweep rather than silently lost.
   */
  async sendTo(chatId: string, text: string): Promise<boolean> {
    if (!this.bot) return false;
    try {
      await this.bot.api.sendMessage(chatId, text);
      return true;
    } catch (e) {
      this.logger.warn(`Telegram send to ${chatId} failed: ${(e as Error).message}`);
      return false;
    }
  }

  /**
   * Free text arrived with NO active booking dialog (`DialogService.onText` returned null) — the seam
   * where the bot used to say nothing at all. That silence bit for real: a broadcast to the client ended
   * with «what's uncomfortable — say so, we'll adjust», an invitation to reply the bot could not receive.
   *
   * The rule (product decision, not inferred): if this chat is a LINKED STAFF member — `User.tgId ===
   * chatId`, any role, not a hardcoded id — relay their text to the other linked OWNERs and tell the
   * sender what happened. A client with no session resolves to no User row at all, so this returns null
   * and the gateway falls back to its old silence — the booking dialog's own territory is untouched.
   *
   * Returns null when the chat names nobody (leave the gateway quiet, as before). Otherwise ALWAYS
   * returns Russian text for the sender — never silence, and never a claim the text arrived if it did
   * not: `sendTo`'s own delivered/failed result decides which confirmation goes back (see `money-and-
   * testing-laws`: a fact from an incomplete read is a lie).
   *
   * One-way by design: the owner reads it in his own Telegram and answers the person directly. No reply
   * path back through the bot is built here.
   */
  async relayFreeText(chatId: string, text: string): Promise<string | null> {
    try {
      const sender = await this.prisma.user.findFirst({
        where: { tgId: chatId, active: true },
        select: { id: true, orgId: true, name: true },
      });
      if (!sender) return null; // not a linked staff member — client-with-no-session silence stands

      const others = await this.prisma.user.findMany({
        where: { orgId: sender.orgId, role: 'OWNER', active: true, tgId: { not: null }, id: { not: sender.id } },
        select: { tgId: true },
      });
      if (others.length === 0) {
        return 'Пока переслать некому: кроме тебя, никто из владельцев ещё не привязал Telegram. Как только привяжут — заработает.';
      }

      const relayText = `✉️ ${sender.name} написал(а) боту:\n${text}`;
      const results = await Promise.all(others.map((o) => this.sendTo(o.tgId!, relayText)));
      if (!results.some(Boolean)) {
        return 'Не получилось переслать: сообщения не дошли ни до кого из привязанных владельцев. Попробуй ещё раз или позвони напрямую.';
      }
      return 'Переслал твоё сообщение остальным привязанным владельцам — ответят тебе сами, я тут только передал.';
    } catch (e) {
      this.logger.warn(`relayFreeText failed: ${(e as Error).message}`);
      return 'Не получилось переслать — попробуй ещё раз или позвони напрямую.';
    }
  }

  /**
   * A new incoming request → ping every owner/admin who linked Telegram. Called fire-and-forget, so
   * it swallows ALL of its own failures (even the admin lookup) — an unhandled rejection here would
   * otherwise surface after the public request has already returned its «ok».
   *
   * The wording stays source-neutral: requests now arrive from the site AND from the bot dialog, so
   * naming one of them would make the push lie about half its traffic.
   */
  async notifyNewRequest(orgId: string, note: string): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { orgId, role: { in: ['OWNER', 'ADMIN'] }, active: true, tgId: { not: null } },
        select: { tgId: true },
      });
      const text = `🆕 Новая заявка:\n${note}`;
      await Promise.all(admins.map((a) => this.sendTo(a.tgId!, text)));
    } catch (e) {
      this.logger.warn(`notifyNewRequest failed: ${(e as Error).message}`);
    }
  }

  /**
   * A booking became CONFIRMED → tell the client, if they linked Telegram. Fire-and-forget.
   *
   * The time is spoken in the ORG's zone, not Moscow's. The slots the client picked from were offered
   * in the studio's own hours, so a hardcoded Moscow here made the confirmation contradict the very
   * keyboard it confirms: a Vladivostok client chose «08:00» and was then told «01:00».
   */
  async notifyBookingConfirmed(bookingId: string, expectedContact?: { chatId: string; phone: string }): Promise<void> {
    try {
      const b = await this.prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
          startsAt: true,
          orgId: true,
          clientId: true,
          org: { select: { timezone: true } },
          client: { select: { tgChatId: true } },
          vehicle: { select: { make: true, model: true } },
          post: { select: { name: true } },
        },
      });
      const chatId = b?.client?.tgChatId;
      if (!chatId || !b?.startsAt) return;
      if (expectedContact) {
        if (chatId !== expectedContact.chatId) return;
        const contact = await this.uniqueContact(b.orgId, chatId);
        if (!contact || contact.id !== b.clientId || contact.phone !== expectedContact.phone) return;
      }
      const car = b.vehicle ? `, ${vehicleTitle(b.vehicle)}` : '';
      const post = b.post ? `, ${b.post.name}` : '';
      const when = dateTime(b.startsAt, b.org.timezone);
      await this.sendTo(chatId, `✅ Ваша запись подтверждена: ${when}${car}${post}.`);
    } catch (e) {
      this.logger.warn(`notifyBookingConfirmed failed: ${(e as Error).message}`);
    }
  }

  /** An order reached READY → tell the client their car is ready. No clock in it, so no zone to get wrong. */
  async notifyOrderReady(orderId: string): Promise<void> {
    try {
      const o = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { client: { select: { tgChatId: true } }, vehicle: { select: { make: true, model: true } } },
      });
      const chatId = o?.client?.tgChatId;
      if (!chatId) return;
      const car = o.vehicle ? vehicleTitle(o.vehicle) : 'Ваш автомобиль';
      await this.sendTo(chatId, `🚗 ${car} готов — можно забирать!`);
    } catch (e) {
      this.logger.warn(`notifyOrderReady failed: ${(e as Error).message}`);
    }
  }

  /**
   * Materials just fell through their thresholds → tell the owners/admins who linked Telegram.
   * One message per recipient listing everything that crossed in THIS operation: an inventory recount
   * can push a dozen materials under at once, and a dozen separate pushes is how a channel gets muted.
   * Fire-and-forget: it swallows all of its own failures, like every other notify*.
   */
  async notifyLowStock(orgId: string, items: LowStockItem[]): Promise<void> {
    if (items.length === 0) return;
    try {
      const admins = await this.stockRecipients(orgId);
      const lines = items.map((i) => `• ${i.name} — ${i.stockQty.toString()} ${i.unit} (порог ${i.minQty.toString()})`);
      const text = `⚠️ Заканчиваются материалы:\n${lines.join('\n')}`;
      await Promise.all(admins.map((a) => this.sendTo(a.tgId!, text)));
    } catch (e) {
      this.logger.warn(`notifyLowStock failed: ${(e as Error).message}`);
    }
  }

  /**
   * Somebody just marked a shelf item as running low / gone. Same recipients as `notifyLowStock` (owners and
   * admins with Telegram) — they are the ones who order. Fire-and-forget, swallows its failures.
   */
  async notifyShelfState(orgId: string, text: string): Promise<void> {
    try {
      const admins = await this.stockRecipients(orgId);
      await Promise.all(admins.map((a) => this.sendTo(a.tgId!, text)));
    } catch (e) {
      this.logger.warn(`notifyShelfState failed: ${(e as Error).message}`);
    }
  }

  /** The morning list for a SHELF studio: what is low or gone and not ordered yet. Empty — silent. */
  async notifyShelfDigest(
    orgId: string,
    items: Array<{ name: string; shelf: string | null; shelfState: 'LOW' | 'OUT' }>,
  ): Promise<void> {
    if (items.length === 0) return;
    const lines = items.map(
      (i) => `• ${i.name} — ${i.shelfState === 'OUT' ? 'нет' : 'кончается'}${i.shelf ? `, полка ${i.shelf}` : ''}`,
    );
    await this.notifyShelfState(orgId, `Что купить (${items.length}):\n${lines.join('\n')}`);
  }

  /**
   * After a stock-take on the shelf: what the count moved into scarcity, in ONE message for the lot. A count of
   * thirty bottles is one act for the admin; ten pushes in a row would be a channel he mutes.
   */
  async notifyShelfCount(
    orgId: string,
    items: Array<{ name: string; shelf: string | null; state: 'LOW' | 'OUT' }>,
  ): Promise<void> {
    if (items.length === 0) return;
    const lines = items.map(
      (i) => `• ${i.name} — ${i.state === 'OUT' ? 'нет' : 'кончается'}${i.shelf ? `, полка ${i.shelf}` : ''}`,
    );
    await this.notifyShelfState(orgId, `После пересчёта:\n${lines.join('\n')}`);
  }

  /** Owners and admins with Telegram — the people who order stock. */
  private stockRecipients(orgId: string) {
    return this.prisma.user.findMany({
      where: { orgId, role: { in: ['OWNER', 'ADMIN'] }, active: true, tgId: { not: null } },
      select: { tgId: true },
    });
  }
}
