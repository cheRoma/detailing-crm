import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Bot, Context } from 'grammy';
import { TELEGRAM_BOT } from './bot.provider';
import { TelegramService } from './telegram.service';
import { installedModules } from '../installed-modules';

/** What a client is told when a handler threw. Never the error itself — it means nothing to them. */
const OOPS = 'Что-то пошло не так. Попробуйте ещё раз: /start';
const BOOKING_CLOSED = 'Онлайн-запись выключена. Чтобы записаться, свяжитесь со студией.';
const WELCOME = 'Добро пожаловать в студию! Выберите класс машины, чтобы посмотреть услуги, цены и свободное время.';

/** Anything can be thrown, not just an Error — reading `.message` off a string throws inside the catch. */
function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Chat opens the shared booking form; only the form can submit a booking. */
@Injectable()
export class TelegramBotGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotGateway.name);

  constructor(
    @Inject(TELEGRAM_BOT) private readonly bot: Bot | null,
    private readonly telegram: TelegramService,
  ) {}

  onModuleInit(): void {
    if (!this.bot) {
      this.logger.log('Telegram bot disabled (no TELEGRAM_BOT_TOKEN)');
      return;
    }
    this.register(this.bot);
    // A failed menu update must not stop polling: /start offers the same button.
    void this.bot.api
      .setChatMenuButton({
        menu_button: installedModules().onlineBooking ? { type: 'web_app', ...this.bookingButton() } : { type: 'commands' },
      })
      .catch((e) => this.logger.warn(`setChatMenuButton failed: ${describe(e)}`));
    // Long-polling, non-blocking: never await, or app bootstrap would hang on the bot's run loop.
    void this.bot
      .start({ onStart: (info) => this.logger.log(`Telegram bot @${info.username} started`) })
      .catch((e) => this.logger.error(`Telegram polling stopped: ${describe(e)}`));
  }

  /** The Mini App's URL. `WEB_URL` is the env the deploy sets; the fallback is the demo stand itself. */
  private webBase(): string {
    const url = process.env.WEB_URL?.trim();
    if (!url) throw new Error('Set WEB_URL to the public HTTPS address of your studio');
    return url.replace(/\/+$/, '');
  }

  private bookingButton() {
    return { text: 'Записаться', web_app: { url: `${this.webBase()}/m` } };
  }

  private bookingKeyboard() {
    return { inline_keyboard: [[this.bookingButton()]] };
  }

  async onModuleDestroy(): Promise<void> {
    await this.bot?.stop();
  }

  /**
   * Wiring the handlers is kept apart from starting the loop so the whole inbound path can be driven
   * offline: `bot.handleUpdate(update)` on a bot given a fake `botInfo` needs neither a token nor the
   * network (see telegram-bot.gateway.spec.ts).
   */
  register(bot: Bot): void {
    // `command` runs before the text handler and does not fall through, so `/start` never reaches it.
    bot.command('start', (ctx) => this.guard(ctx, 'start', () => this.onStart(ctx)));
    bot.on('message:contact', (ctx) => this.guard(ctx, 'contact', () => this.onContact(ctx)));
    bot.on('callback_query:data', (ctx) => this.guard(ctx, 'callback', () => this.onCallback(ctx)));
    bot.on('message:text', (ctx) => this.guard(ctx, 'text', () => this.onText(ctx)));
    // grammY's own last line of defence, and the reason a handler may never throw: the DEFAULT error
    // boundary logs and then stops the bot outright. One bad update would take booking down for
    // everyone until the process restarts.
    bot.catch((err) => this.logger.error(`Telegram update ${err.ctx.update.update_id} failed: ${describe(err.error)}`));
  }

  /**
   * Every handler runs inside this: one malformed update must not cost everyone else their bot.
   *
   * The apology is itself wrapped in `try`, not merely `.catch()`ed: `ctx.reply()` THROWS SYNCHRONOUSLY
   * when the update carries no chat to answer («Missing information for API call to sendMessage»), so
   * there is no promise to attach a catch to — the throw would sail straight out of the very handler
   * that exists to contain it, and grammY's default error boundary answers that by STOPPING the bot.
   */
  private async guard(ctx: Context, what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (e) {
      this.logger.error(`Telegram ${what} handler failed: ${describe(e)}`);
      try {
        await ctx.reply(OOPS);
      } catch (e2) {
        // Nothing left to do: the chat may have blocked us, or there is no chat to speak to at all.
        this.logger.warn(`Telegram ${what} apology undeliverable: ${describe(e2)}`);
      }
    }
  }

  private async onStart(ctx: Context): Promise<void> {
    const token = ctx.match?.toString().trim();
    const chat = ctx.chat;
    if (!chat) return;

    // Only a private chat may be bound: a group `chat.id` would fan every staff notification out to
    // the whole group, and consume the one-time token doing it.
    if (chat.type !== 'private') {
      await ctx.reply(
        token
          ? 'Откройте служебную ссылку в личном чате с ботом.'
          : installedModules().onlineBooking ? 'Напишите мне в личные сообщения, чтобы записаться.' : BOOKING_CLOSED,
      );
      return;
    }
    if (token) {
      const res = await this.telegram.linkStaffByToken(token, String(chat.id));
      await ctx.reply('name' in res ? `Готово, ${res.name}. Уведомления придут сюда.` : res.error);
      return;
    }

    if (!installedModules().onlineBooking) {
      await ctx.reply(BOOKING_CLOSED);
      return;
    }
    const reply_markup = this.bookingKeyboard();
    await ctx.reply(WELCOME, { reply_markup });
  }

  private async onContact(ctx: Context): Promise<void> {
    const contact = ctx.message?.contact;
    const chat = ctx.chat;
    if (!contact || !chat) return;
    if (!installedModules().onlineBooking) {
      await ctx.reply(BOOKING_CLOSED);
      return;
    }
    // Only a private chat — a contact shared in a group would fan the client's booking notifications
    // out to the whole group.
    if (chat.type !== 'private') {
      await ctx.reply('Откройте запись в личном чате с ботом.');
      return;
    }
    if (!ctx.from || contact.user_id !== ctx.from.id || ctx.message?.forward_origin) {
      await ctx.reply('Откройте форму записи. Там можно поделиться своим номером или ввести телефон вручную.', {
        reply_markup: this.bookingKeyboard(),
      });
      return;
    }
    await this.telegram.acceptOwnContact(String(chat.id), contact.phone_number, contact.first_name);
    await ctx.reply('Спасибо за номер. Кнопка ниже открывает форму записи.', {
      disable_notification: true,
      reply_markup: this.bookingKeyboard(),
    });
  }

  /** Old booking buttons still arrive as callbacks; the current web_app button opens a URL directly. */
  private async onCallback(ctx: Context): Promise<void> {
    await ctx.answerCallbackQuery().catch((e: unknown) => this.logger.debug(`answerCallbackQuery: ${describe(e)}`));
    if (ctx.chat?.type !== 'private') return;
    if (!installedModules().onlineBooking) {
      await ctx.reply(BOOKING_CLOSED);
      return;
    }
    await ctx.reply('Эта кнопка устарела. Чтобы выбрать услугу и время, откройте форму записи.', {
      reply_markup: this.bookingKeyboard(),
    });
  }

  private async onText(ctx: Context): Promise<void> {
    const text = ctx.message?.text;
    if (!text || text.startsWith('/') || ctx.chat?.type !== 'private') return;
    const relayed = await this.telegram.relayFreeText(String(ctx.chat.id), text);
    if (relayed) await ctx.reply(relayed);
  }
}
