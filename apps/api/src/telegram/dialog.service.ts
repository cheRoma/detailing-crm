import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { canonicalRuPhone } from '../common/phone';
import { ActionKind, Button, DialogState, encodeAction, Reply, Step, decodeAction } from './dialog-state';
import { carLabel, dateTime, dayLabel, hhmm, rows } from './dialog-format';
import { MAX_OPEN_REQUESTS } from './request-limits';

/**
 * The steps in flow order. Both vehicle steps share a rank: they are the same question (which car?),
 * asked with buttons of a linked client and with free text of a guest.
 */
const STEP_ORDER: Record<Step, number> = {
  CONTACT: 0,
  SERVICE: 1,
  VEHICLE: 2,
  VEHICLE_TEXT: 2,
  DAY: 3,
  SLOT: 4,
  COMMENT: 5,
  CONFIRM: 6,
};

/** The step whose keyboard issues each action. `null` = legal anywhere (abandoning is always allowed). */
const EMITTED_AT: Record<ActionKind, Step | null> = {
  page: 'SERVICE',
  svc: 'SERVICE',
  veh: 'VEHICLE',
  day: 'DAY',
  slot: 'SLOT',
  skip: 'COMMENT',
  send: 'CONFIRM',
  cancel: null,
};

/**
 * The gate is MONOTONE, not an equality check: an action is honoured from its own step or from any
 * LATER one, never from an earlier one.
 *
 * Forward taps must be refused — that is the whole point: Telegram leaves every old keyboard tappable
 * forever, so without this a guest could tap a stale service button while the dialog still stands at
 * CONTACT, sail past the contact step, and file a request with an empty phone the admin cannot act on.
 *
 * But backward taps are ordinary use, not an attack: the slot keyboard sits one message above the
 * comment prompt, so a client who picks 10:00, reads «add a comment», changes their mind and taps
 * 11:00 is simply correcting a mis-tap. Demanding strict equality answered that with «this button is
 * stale, start over» — which is how a bot gets abandoned. Going back is allowed; the step's handler is
 * then responsible for forgetting whatever that return invalidates (see invalidateAfter*).
 */
function isHonoured(kind: ActionKind, step: Step): boolean {
  const emitter = EMITTED_AT[kind];
  return emitter === null || STEP_ORDER[emitter] <= STEP_ORDER[step];
}

const TTL_MS = 30 * 60 * 1000; // an abandoned dialog is forgotten; the bot asks the client to /start again
const PAGE_SIZE = 8; // services per page — a taller keyboard scrolls off a phone screen
const HORIZON_DAYS = 14;
const CAR_MAX = 120;
const COMMENT_MAX = 300;

/**
 * The booking dialog as a pure state machine: it is handed what the user did and returns what to say
 * (`Reply`). It knows nothing about grammY — TelegramService renders the reply — so the whole
 * conversation is driven in e2e without a bot token and without touching the network.
 *
 * State is a Map in memory with a 30-minute TTL. Long-polling runs one instance, so there is no race
 * to lose; a restart drops half-built dialogs and the client simply starts over. That is the trade we
 * chose over a table.
 */
@Injectable()
export class DialogService {
  private readonly logger = new Logger(DialogService.name);
  private readonly states = new Map<string, DialogState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly config: ConfigService,
  ) {}

  /** Forget this chat's dialog. Public so `/start` (and tests) can rewind. */
  reset(chatId: string): void {
    this.states.delete(chatId);
  }

  /** `/start` with no token: a client wants to book. */
  async start(chatId: string): Promise<Reply> {
    this.prune();
    this.reset(chatId);
    const org = await this.resolveOrg(chatId);
    if (!org) return { text: 'Запись через бота пока недоступна. Обратитесь к администратору.' };
    // The limit is per CHAT, so it is checked before we know (or care) whether this chat is a linked
    // client or a guest — a guest has no Client row to hang a count on.
    if (await this.overLimit(org.orgId, chatId)) return this.tooManyOpen();
    if (org.clientId) return this.beginLinked(chatId, org.orgId, org.timeZone, org.clientId);

    this.states.set(chatId, { step: 'CONTACT', orgId: org.orgId, timeZone: org.timeZone, touchedAt: Date.now() });
    return {
      text: 'Здравствуйте! Чтобы записаться, поделитесь, пожалуйста, номером телефона.',
      requestContact: true,
    };
  }

  /**
   * The client shared their phone. Matched to a Client OF THIS DIALOG'S ORG → bind the chat; otherwise
   * carry on as a guest.
   *
   * The tenant was fixed by `/start` (resolveOrg) and this step MUST NOT move it. A phone number is not
   * proof of tenancy: the same number can sit in the client book of any number of studios, and the one
   * a guest shares is a claim about who they are, not about which business the bot belongs to. Matching
   * it across the whole table let a guest's real contact silently relocate the dialog into a stranger's
   * org — its services on the keyboard, its calendar, its inbox getting the request. So the match is
   * scoped to `s.orgId`; a client who exists only elsewhere is simply unknown HERE, and is walked on as
   * a guest in the org the bot was configured for.
   */
  async onContact(chatId: string, phone: string, firstName?: string): Promise<Reply> {
    const s = this.get(chatId);
    if (!s) return this.stale();

    const match = await this.matchClient(s.orgId, phone);
    if (match) {
      await this.prisma.client.update({ where: { id: match.id }, data: { tgChatId: chatId } });
      const { orgId, timeZone } = s;
      this.reset(chatId);
      // No second limit check: the org cannot change here any more, and `/start` already gated this
      // chat against this very org.
      return this.beginLinked(chatId, orgId, timeZone, match.id);
    }

    // No Client row is created for a guest: an unconfirmed request must not pollute the client book —
    // the admin creates the client when they confirm the request.
    s.guestName = (firstName?.trim() || 'Гость').slice(0, CAR_MAX);
    s.guestPhone = phone;
    return this.serviceStep(s, 0);
  }

  /** An inline button was tapped. */
  async onCallback(chatId: string, data: string): Promise<Reply> {
    const action = decodeAction(data);
    if (!action) return { text: 'Не понял. Начнём заново: /start' };
    const s = this.get(chatId);
    if (!s) return this.stale();
    // A tap that would jump the dialog FORWARD past a step it never reached changes nothing — the
    // state is left exactly as it was, so the client can carry on with the current keyboard.
    if (!isHonoured(action.kind, s.step)) return this.expired();

    switch (action.kind) {
      case 'page':
        return this.serviceStep(s, Math.max(0, Number(action.value) || 0));
      case 'svc':
        return this.chooseService(s, action.value);
      case 'veh':
        return this.chooseVehicle(s, action.value);
      case 'day':
        return this.chooseDay(s, action.value);
      case 'slot':
        return this.chooseSlot(s, action.value);
      case 'skip':
        s.comment = undefined;
        return this.confirmStep(s);
      case 'send':
        return this.send(chatId, s);
      case 'cancel':
        this.reset(chatId);
        return { text: 'Хорошо, отменили. Если передумаете — /start.' };
    }
  }

  /** Free text. Only the car and the comment steps read it; everywhere else the bot stays silent. */
  async onText(chatId: string, text: string): Promise<Reply | null> {
    const s = this.get(chatId);
    if (!s) return null;
    const clean = text.replace(/[\r\n]+/g, ' ').trim();

    if (s.step === 'VEHICLE_TEXT') {
      if (!clean) return { text: 'Напишите, пожалуйста, марку, модель и номер авто.' };
      s.vehicleId = undefined;
      this.invalidateAfterVehicle(s); // answering the car question again re-opens the day question
      s.vehicleText = clean.slice(0, CAR_MAX);
      return this.dayStep(s);
    }
    if (s.step === 'COMMENT') {
      s.comment = clean.slice(0, COMMENT_MAX) || undefined;
      return this.confirmStep(s);
    }
    return null;
  }

  // ---- steps ---------------------------------------------------------------------------------

  private async beginLinked(chatId: string, orgId: string, timeZone: string, clientId: string): Promise<Reply> {
    const s: DialogState = { step: 'SERVICE', orgId, timeZone, clientId, touchedAt: Date.now() };
    this.states.set(chatId, s);
    return this.serviceStep(s, 0);
  }

  private async overLimit(orgId: string, chatId: string): Promise<boolean> {
    return (await this.bookings.countOpenRequestsForChat(orgId, chatId)) >= MAX_OPEN_REQUESTS;
  }

  private tooManyOpen(): Reply {
    return {
      text: 'У вас уже есть необработанные заявки. Дождитесь, пожалуйста, звонка администратора — он подтвердит запись.',
    };
  }

  /** Flat list of active services, 8 per page. No categories: a studio's menu is short. */
  private async serviceStep(s: DialogState, page: number): Promise<Reply> {
    const services = await this.prisma.service.findMany({
      where: { orgId: s.orgId, active: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    if (services.length === 0) return { text: 'Услуги пока не заведены. Позвоните нам, пожалуйста.' };

    // A page past the end (a stale keyboard after services were archived) wraps to the first, so the
    // client is never shown an empty keyboard and left stuck.
    const lastPage = Math.floor((services.length - 1) / PAGE_SIZE);
    const cur = page > lastPage ? 0 : page;
    const from = cur * PAGE_SIZE;
    const slice = services.slice(from, from + PAGE_SIZE);
    const buttons: Button[][] = slice.map((sv) => [{ text: sv.name, data: encodeAction('svc', sv.id) }]);
    if (cur < lastPage) {
      buttons.push([{ text: 'Ещё →', data: encodeAction('page', String(cur + 1)) }]);
    }
    s.step = 'SERVICE';
    return { text: 'Выберите услугу:', buttons };
  }

  private async chooseService(s: DialogState, id: string): Promise<Reply> {
    const svc = await this.prisma.service.findFirst({
      where: { id, orgId: s.orgId, active: true },
      select: { id: true, name: true, durationMin: true, postKind: true },
    });
    if (!svc) {
      const again = await this.serviceStep(s, 0);
      return { ...again, text: 'Эта услуга больше недоступна. Выберите другую:' };
    }
    this.invalidateAfterService(s);
    s.serviceId = svc.id;
    s.serviceName = svc.name;
    s.durationMin = svc.durationMin;
    s.postKind = svc.postKind;
    return this.vehicleStep(s);
  }

  /**
   * Everything downstream of the service, forgotten. A different service has a different DURATION, so
   * every later choice was made against the wrong grid: a 21:00 start fits a 1-hour wash before the
   * 22:00 close but runs past it for a 3-hour detail. The slot keyboard is rebuilt from the new
   * duration when the client reaches the day step again.
   *
   * Cleared EXPLICITLY rather than relying on chooseDay happening to rebuild `offeredSlots`: that is an
   * emergent property of today's flow, and the next edit to it would silently reopen the hole.
   */
  private invalidateAfterService(s: DialogState): void {
    s.vehicleId = undefined;
    s.vehicleText = undefined; // the car step re-asks either way — do not carry a half-answer forward
    s.comment = undefined;
    this.invalidateAfterVehicle(s);
  }

  /** The day list is drawn from the service's duration, so a re-pick of the car re-offers the days. */
  private invalidateAfterVehicle(s: DialogState): void {
    s.day = undefined;
    s.offeredDays = undefined;
    this.invalidateAfterDay(s);
  }

  /** A different day means the chosen instant, and the keyboard it came from, are both meaningless. */
  private invalidateAfterDay(s: DialogState): void {
    s.startsAt = undefined;
    s.offeredSlots = undefined;
  }

  /** A linked client picks a car from their own; a guest types it in. */
  private async vehicleStep(s: DialogState, notice?: string): Promise<Reply> {
    if (s.clientId) {
      const cars = await this.prisma.vehicle.findMany({
        where: { orgId: s.orgId, clientId: s.clientId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, make: true, model: true, plate: true },
      });
      if (cars.length > 0) {
        s.step = 'VEHICLE';
        const buttons: Button[][] = cars.map((v) => [{ text: carLabel(v), data: encodeAction('veh', v.id) }]);
        buttons.push([{ text: 'Другое авто', data: encodeAction('veh', 'new') }]);
        return { text: notice ?? 'Какое авто?', buttons };
      }
    }
    s.step = 'VEHICLE_TEXT';
    return { text: notice ?? 'Напишите марку, модель и номер авто. Например: BMW X5, А123БВ77' };
  }

  private async chooseVehicle(s: DialogState, value: string): Promise<Reply> {
    if (value === 'new' || !s.clientId) {
      s.step = 'VEHICLE_TEXT';
      s.vehicleId = undefined;
      s.vehicleText = undefined;
      this.invalidateAfterVehicle(s);
      return { text: 'Напишите марку, модель и номер авто. Например: BMW X5, А123БВ77' };
    }
    // Telegram does not sign `callback_data`, so an id here is whatever the client chose to send. The
    // lookup is scoped by org AND by THIS chat's client, so a neighbour's car simply does not exist —
    // we do not lean on createRequestFromTelegram to catch it several steps later.
    const car = await this.prisma.vehicle.findFirst({
      where: { id: value, orgId: s.orgId, clientId: s.clientId },
      select: { id: true, make: true, model: true, plate: true },
    });
    if (!car) return this.vehicleStep(s, 'Не нашли это авто. Выберите из списка:');
    // Re-picking the car from a later step sends us back to the day list, so a time chosen against the
    // previous pass must not linger in state — the client picks it again from a fresh keyboard.
    this.invalidateAfterVehicle(s);
    s.vehicleId = car.id;
    s.vehicleText = carLabel(car);
    return this.dayStep(s);
  }

  private async dayStep(s: DialogState): Promise<Reply> {
    const days = await this.bookings.freeDays(s.orgId, s.durationMin ?? 60, s.postKind ?? 'DETAILING', HORIZON_DAYS);
    if (days.length === 0) {
      return { text: 'Свободных дней на ближайшие две недели нет. Позвоните нам, пожалуйста.' };
    }
    s.step = 'DAY';
    s.offeredDays = days; // only these may come back — see DialogState.offeredDays
    const now = new Date();
    const buttons = rows(
      days.map((d) => ({ text: dayLabel(d, now, s.timeZone), data: encodeAction('day', d) })),
      3,
    );
    return { text: 'Выберите день:', buttons };
  }

  private async chooseDay(s: DialogState, day: string): Promise<Reply> {
    // Membership, not a shape check: a regex would happily accept `2031-04-17` and book five years
    // out, which is exactly what the 14-day horizon exists to prevent.
    if (!s.offeredDays?.includes(day)) return this.expired();
    const slots = await this.bookings.freeSlots(s.orgId, day, s.durationMin ?? 60, s.postKind ?? 'DETAILING');
    if (slots.length === 0) return { text: 'Этот день только что заняли. Выберите другой: /start' };
    // Picking a day again (from SLOT, or from further along) drops the instant chosen on the old day.
    // `offeredDays` deliberately survives — the client is still standing on that same day keyboard.
    this.invalidateAfterDay(s);
    s.day = day;
    s.step = 'SLOT';
    s.offeredSlots = slots.map((t) => t.toISOString());
    const buttons = rows(
      slots.map((t) => ({ text: hhmm(t, s.timeZone), data: encodeAction('slot', t.toISOString()) })),
      4,
    );
    return { text: 'Выберите время:', buttons };
  }

  private chooseSlot(s: DialogState, iso: string): Reply {
    // Same rule as the day: only an instant we put on a button. Otherwise the client can land on a
    // time from a different day than the one the confirmation screen goes on to show them.
    if (!s.offeredSlots?.includes(iso)) return this.expired();
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return this.expired();
    s.startsAt = t;
    s.step = 'COMMENT';
    return {
      text: 'Добавьте комментарий (пожелания, что беспокоит) или пропустите.',
      buttons: [[{ text: 'Пропустить', data: encodeAction('skip') }]],
    };
  }

  private confirmStep(s: DialogState): Reply {
    s.step = 'CONFIRM';
    const lines = [
      `Услуга: ${s.serviceName ?? '—'}`,
      `Авто: ${s.vehicleText ?? '—'}`,
      `Время: ${s.startsAt ? dateTime(s.startsAt, s.timeZone) : '—'}`,
      s.comment ? `Комментарий: ${s.comment}` : null,
    ].filter((l): l is string => l !== null);
    return {
      text: `Проверьте заявку:\n${lines.join('\n')}`,
      buttons: [
        [
          { text: 'Отправить', data: encodeAction('send') },
          { text: 'Отменить', data: encodeAction('cancel') },
        ],
      ],
    };
  }

  private async send(chatId: string, s: DialogState): Promise<Reply> {
    // Validate BEFORE claiming, so an incomplete dialog is not silently destroyed and told «already
    // sent» when nothing was sent. A request with no phone is useless to the admin — there is nobody
    // to call back — so it is refused outright rather than filed.
    if (!s.serviceId || !s.startsAt) return this.expired();
    if (!s.clientId && !s.guestPhone) {
      this.logger.warn(`send from chat ${chatId} without a phone — refused`);
      return { text: 'Не хватает вашего номера. Начнём заново: /start' };
    }

    // Claim second — but still synchronously, BEFORE the first `await`. Both taps of a double click
    // are delivered concurrently; dropping the state here means the second one finds no dialog and is
    // answered «already sent» instead of filing a duplicate. (Same claim-first trick as the reminder
    // sweep.)
    this.reset(chatId);

    const who = await this.identity(s);
    if (!who.phone) {
      this.logger.warn(`send from chat ${chatId} resolved to an empty phone — refused`);
      return { text: 'Не хватает вашего номера. Начнём заново: /start' };
    }
    try {
      await this.bookings.createRequestFromTelegram({
        orgId: s.orgId,
        startsAt: s.startsAt,
        serviceId: s.serviceId,
        chatId, // stamped on the row: this is what the spam guard counts, guest or not
        clientId: s.clientId,
        vehicleId: s.vehicleId,
        name: who.name,
        phone: who.phone,
        car: s.vehicleText,
        comment: s.comment,
      });
    } catch (e) {
      this.logger.warn(`booking request from chat ${chatId} failed: ${(e as Error).message}`);
      return { text: 'Это время только что заняли. Начнём заново: /start' };
    }
    return { text: 'Заявка отправлена. Администратор свяжется с вами и подтвердит запись.' };
  }

  // ---- helpers -------------------------------------------------------------------------------

  /** Who the request is filed for: the linked client's card, or the contact a guest shared. */
  private async identity(s: DialogState): Promise<{ name: string; phone: string }> {
    if (s.clientId) {
      const c = await this.prisma.client.findFirst({
        where: { id: s.clientId, orgId: s.orgId },
        select: { name: true, phone: true },
      });
      if (c) return { name: c.name, phone: c.phone ?? s.guestPhone ?? '' };
    }
    return { name: s.guestName ?? 'Гость', phone: s.guestPhone ?? '' };
  }

  /**
   * Which org this chat is booking into: the client's own if the chat is linked, else the configured
   * slug, else the only org there is. Anything ambiguous switches the dialog off rather than guessing
   * a tenant.
   */
  private async resolveOrg(chatId: string): Promise<{ orgId: string; timeZone: string; clientId?: string } | null> {
    const client = await this.prisma.client.findFirst({
      where: { tgChatId: chatId },
      select: { id: true, orgId: true, org: { select: { timezone: true } } },
    });
    if (client) return { orgId: client.orgId, timeZone: client.org.timezone, clientId: client.id };

    const slug = this.config.get<string>('TELEGRAM_ORG_SLUG');
    if (slug) {
      const org = await this.prisma.org.findUnique({ where: { slug }, select: { id: true, timezone: true } });
      return org ? { orgId: org.id, timeZone: org.timezone } : null;
    }
    const orgs = await this.prisma.org.findMany({ take: 2, select: { id: true, timezone: true } });
    return orgs.length === 1 ? { orgId: orgs[0].id, timeZone: orgs[0].timezone } : null;
  }

  /**
   * Exactly one Client of THIS org on this canonical phone, or nothing — an ambiguous number must not
   * bind. The org is an argument, never a result: the caller's tenant decides where we look, and what
   * we find can never move it (see `onContact`).
   */
  private async matchClient(orgId: string, phone: string): Promise<{ id: string } | null> {
    const target = canonicalRuPhone(phone);
    if (!target) return null;
    // Stored phones are free-form («+7 (916) 123-45-67»), so they cannot be matched in SQL; the book
    // is canonicalised in JS. Only this org's book is read — a namesake number in another tenant is
    // none of this dialog's business, and must not even count towards ambiguity here.
    const candidates = await this.prisma.client.findMany({
      where: { orgId, phone: { not: null } },
      select: { id: true, phone: true },
    });
    const matches = candidates.filter((c) => canonicalRuPhone(c.phone) === target);
    return matches.length === 1 ? { id: matches[0].id } : null;
  }

  private get(chatId: string): DialogState | null {
    const s = this.states.get(chatId);
    if (!s) return null;
    if (Date.now() - s.touchedAt > TTL_MS) {
      this.states.delete(chatId);
      return null;
    }
    s.touchedAt = Date.now();
    return s;
  }

  /** Abandoned dialogs are only ever dropped lazily, so sweep on `/start` — the one call that is rare. */
  private prune(): void {
    const cutoff = Date.now() - TTL_MS;
    for (const [chatId, s] of this.states) if (s.touchedAt < cutoff) this.states.delete(chatId);
  }

  private stale(): Reply {
    return { text: 'Заявка уже отправлена или диалог устарел. Начнём заново: /start' };
  }

  /** A tap from a keyboard that no longer matches where the dialog stands. */
  private expired(): Reply {
    return { text: 'Кнопка устарела. Начнём заново: /start' };
  }
}
