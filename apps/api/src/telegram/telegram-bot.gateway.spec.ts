import { Bot, Transformer } from 'grammy';
import type { Chat, Update, UserFromGetMe } from 'grammy/out/types';
import { TelegramBotGateway } from './telegram-bot.gateway';
import { TelegramService } from './telegram.service';

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: 'Bot',
  username: 'testbot',
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
} as UserFromGetMe;

// Distinct IDs make it visible that contact ownership and delivery use different fields.
const CHAT: Chat.PrivateChat = { id: 555, type: 'private', first_name: 'Клиент' };
const FROM = { id: 777, is_bot: false, first_name: 'Клиент' };
const GROUP: Chat.GroupChat = { id: -222, type: 'group', title: 'Студия' };
const CONTACT = { phone_number: '+79990000000', first_name: 'Имя из контакта', user_id: FROM.id };
const BOOK_BUTTON = { text: 'Записаться', web_app: { url: 'https://crm.studio.example/m' } };
const BOOK_MARKUP = { inline_keyboard: [[BOOK_BUTTON]] };

let seq = 0;
const message = (fields: Record<string, unknown>): Update =>
  ({ update_id: ++seq, message: { message_id: ++seq, date: 0, chat: CHAT, from: FROM, ...fields } }) as Update;

const command = (text: string, chat: Chat = CHAT): Update =>
  message({ chat, text, entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] });

const callback = (data: string, chat: Chat = CHAT): Update =>
  ({
    update_id: ++seq,
    callback_query: {
      id: 'q1',
      from: FROM,
      chat_instance: 'ci',
      data,
      message: { message_id: ++seq, date: 0, chat, from: BOT_INFO },
    },
  }) as Update;

describe('TelegramBotGateway', () => {
  let bot: Bot;
  let calls: { method: string; payload: Record<string, unknown> }[];
  let telegram: jest.Mocked<Pick<TelegramService, 'linkStaffByToken' | 'relayFreeText' | 'acceptOwnContact'>>;
  let fail: string[];
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, WEB_URL: 'https://crm.studio.example/', ONLINE_BOOKING_ENABLED: 'true' };
    calls = [];
    fail = [];
    bot = new Bot('12345:fake-token-never-used', { botInfo: BOT_INFO });
    jest.spyOn(bot, 'start').mockResolvedValue();
    const intercept: Transformer = (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      if (fail.includes(method)) throw new Error(`${method} unavailable`);
      return Promise.resolve({ ok: true, result: true } as unknown as never);
    };
    bot.api.config.use(intercept);
    telegram = {
      linkStaffByToken: jest.fn().mockResolvedValue({ name: 'Иван' }),
      relayFreeText: jest.fn().mockResolvedValue(null),
      acceptOwnContact: jest.fn().mockResolvedValue(undefined),
    };
    new TelegramBotGateway(bot, telegram as unknown as TelegramService).onModuleInit();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  const outgoing = () => calls.filter(({ method }) => method === 'sendMessage' || method === 'sendPhoto');

  it('keeps staff linking but never offers a booking or collects a contact when online booking is off', async () => {
    const env = jest.replaceProperty(process, 'env', { ...process.env, ONLINE_BOOKING_ENABLED: 'false' });
    try {
      await bot.handleUpdate(command('/start'));
      await bot.handleUpdate(message({ contact: CONTACT }));
      await bot.handleUpdate(callback('old-booking'));
      expect(JSON.stringify(outgoing())).not.toContain('web_app');
      expect(telegram.acceptOwnContact).not.toHaveBeenCalled();
      await bot.handleUpdate(command('/start staff-token'));
      expect(telegram.linkStaffByToken).toHaveBeenCalledWith('staff-token', String(CHAT.id));
    } finally {
      env.restore();
    }
  });

  it('opens the same form from the menu and from the only button in the /start greeting', async () => {
    await bot.handleUpdate(command('/start'));
    expect(calls).toContainEqual({
      method: 'setChatMenuButton',
      payload: { menu_button: { type: 'web_app', ...BOOK_BUTTON } },
    });
    expect(outgoing()).toEqual([{
      method: 'sendMessage',
      payload: expect.objectContaining({
        chat_id: CHAT.id,
        reply_markup: BOOK_MARKUP,
      }),
    }]);
  });

  it.each(['send', 'svc:old-id', 'cancel'])('acknowledges a stale %s button and points to the form', async (data) => {
    await bot.handleUpdate(callback(data));
    expect(calls.filter(({ method }) => method !== 'setChatMenuButton')).toEqual([
      { method: 'answerCallbackQuery', payload: expect.objectContaining({ callback_query_id: 'q1' }) },
      { method: 'sendMessage', payload: expect.objectContaining({
        chat_id: CHAT.id,
        text: expect.stringMatching(/кнопка устарела/i),
        reply_markup: BOOK_MARKUP,
      }) },
    ]);
  });

  it('still offers the form when Telegram has already expired the callback query', async () => {
    fail = ['answerCallbackQuery'];
    await bot.handleUpdate(callback('send'));
    expect(outgoing().at(-1)?.payload.reply_markup).toEqual(BOOK_MARKUP);
  });

  it('keeps staff token linking separate from booking', async () => {
    await bot.handleUpdate(command('/start abc123'));
    expect(telegram.linkStaffByToken).toHaveBeenCalledWith('abc123', String(CHAT.id));
    expect(outgoing()).toHaveLength(1);
    expect(outgoing()[0].payload.text).toContain('Готово, Иван');
    expect(outgoing()[0].payload.reply_markup).toBeUndefined();
  });

  it('accepts an own contact and quietly offers the form without claiming a link or booking', async () => {
    await bot.handleUpdate(message({ contact: CONTACT }));
    expect(telegram.acceptOwnContact).toHaveBeenCalledWith(String(CHAT.id), CONTACT.phone_number, CONTACT.first_name);
    expect(telegram.relayFreeText).not.toHaveBeenCalled();
    expect(outgoing()).toMatchObject([{
      method: 'sendMessage',
      payload: {
        chat_id: CHAT.id,
        text: 'Спасибо за номер. Кнопка ниже открывает форму записи.',
        disable_notification: true,
        reply_markup: BOOK_MARKUP,
      },
    }]);
  });

  it.each([
    { contact: { ...CONTACT, user_id: 999 } },
    { contact: { ...CONTACT, user_id: undefined } },
    { from: undefined, contact: { ...CONTACT, user_id: undefined } },
    { contact: CONTACT, forward_origin: { type: 'user', date: 0, sender_user: FROM } },
  ])('rejects an unverified or forwarded contact', async (fields) => {
    await bot.handleUpdate(message(fields));
    expect(telegram.acceptOwnContact).not.toHaveBeenCalled();
    expect(outgoing()[0].payload.reply_markup).toEqual(BOOK_MARKUP);
  });

  it('keeps tokens, forms, contacts and staff relay private', async () => {
    await bot.handleUpdate(command('/start abc123', GROUP));
    await bot.handleUpdate(command('/start', GROUP));
    await bot.handleUpdate(callback('send', GROUP));
    await bot.handleUpdate(message({ chat: GROUP, contact: CONTACT }));
    await bot.handleUpdate(message({ chat: GROUP, text: 'Сообщение в группе' }));
    expect(telegram.linkStaffByToken).not.toHaveBeenCalled();
    expect(telegram.acceptOwnContact).not.toHaveBeenCalled();
    expect(telegram.relayFreeText).not.toHaveBeenCalled();
    expect(outgoing().map(({ payload }) => payload.text)).toEqual(Array(3).fill(expect.stringMatching(/личн/)));
    expect(outgoing().every(({ payload }) => payload.reply_markup === undefined)).toBe(true);
  });

  it('ignores unknown commands', async () => {
    await bot.handleUpdate(command('/help'));
    expect(telegram.relayFreeText).not.toHaveBeenCalled();
    expect(outgoing()).toHaveLength(0);
  });

  it('does not continue an old booking when a client sends car details', async () => {
    await bot.handleUpdate(message({ text: 'BMW X5' }));
    expect(telegram.relayFreeText).toHaveBeenCalledWith(String(CHAT.id), 'BMW X5');
    expect(outgoing()).toHaveLength(0);
  });

  it('delivers the relay confirmation to linked staff', async () => {
    telegram.relayFreeText.mockResolvedValue('Переслал сообщение владельцу.');
    await bot.handleUpdate(message({ text: 'Нужно перенести запись' }));
    expect(telegram.relayFreeText).toHaveBeenCalledWith(String(CHAT.id), 'Нужно перенести запись');
    expect(outgoing()[0].payload.text).toBe('Переслал сообщение владельцу.');
  });

  it('contains handler failures even when the error reply cannot be delivered', async () => {
    telegram.linkStaffByToken.mockRejectedValue(new Error('Database unavailable'));
    await expect(bot.handleUpdate(command('/start abc123'))).resolves.toBeUndefined();
    expect(outgoing()[0].payload.text).toContain('Что-то пошло не так');
    fail = ['sendMessage'];
    await expect(bot.handleUpdate(command('/start abc123'))).resolves.toBeUndefined();
  });
});
