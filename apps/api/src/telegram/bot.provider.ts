import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot } from 'grammy';

/**
 * The bot itself, as a provider — a leaf that knows only grammY and the config.
 *
 * It exists so that nothing which owns Telegram behaviour has to construct it: TelegramService (which
 * only sends) and the gateway (which only receives) are handed the same instance. That is what keeps
 * the import graph acyclic — see telegram-bot.gateway.ts.
 *
 * `null` without a token: dev and tests then never touch the network, and every send is a no-op.
 */
export const TELEGRAM_BOT = 'TELEGRAM_BOT';

export const botProvider: Provider = {
  provide: TELEGRAM_BOT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): Bot | null => {
    const token = config.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) return null;
    const apiRoot = config.get<string>('TELEGRAM_API_ROOT')?.trim().replace(/\/+$/, '');
    return apiRoot ? new Bot(token, { client: { apiRoot } }) : new Bot(token);
  },
};
