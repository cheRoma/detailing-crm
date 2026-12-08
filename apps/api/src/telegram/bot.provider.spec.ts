import { FactoryProvider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot } from 'grammy';
import { botProvider } from './bot.provider';

/**
 * Фабрика решает, ходит бот в Telegram напрямую или через релей. На российском стенде
 * api.telegram.org может стать недоступен, и между «уведомления работают» и молча онемевшим ботом
 * стоит ровно эта развилка — поэтому она покрыта, а не принята на веру.
 */
const factory = (botProvider as FactoryProvider).useFactory as (config: ConfigService) => Bot | null;

const configOf = (env: Record<string, string | undefined>): ConfigService =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

/** Форма настоящая, но токен выдуманный: конструктор grammY проверяет форму и в сеть не ходит. */
const TOKEN = '123456:AAAAaaaaBBBBbbbbCCCCccccDDDDddddEEE';

describe('botProvider', () => {
  it('без токена возвращает null — dev и тесты не касаются сети', () => {
    expect(factory(configOf({}))).toBeNull();
  });

  it('без релея ходит в Telegram напрямую', () => {
    const bot = factory(configOf({ TELEGRAM_BOT_TOKEN: TOKEN }));
    expect(bot?.api.options?.apiRoot).toBeUndefined();
  });

  it('с TELEGRAM_API_ROOT ходит через релей', () => {
    const bot = factory(
      configOf({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_ROOT: 'https://telegram-proxy.example' }),
    );
    expect(bot?.api.options?.apiRoot).toBe('https://telegram-proxy.example');
  });

  it('срезает хвостовой слэш — на нём grammY бросает прямо в фабрике, и API не стартует', () => {
    const bot = factory(
      configOf({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_ROOT: 'https://telegram-proxy.example/' }),
    );
    expect(bot?.api.options?.apiRoot).toBe('https://telegram-proxy.example');
  });

  it('пустая TELEGRAM_API_ROOT читается как отсутствующая — иначе пробел в .env убил бы отправку', () => {
    const bot = factory(configOf({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_ROOT: '   ' }));
    expect(bot?.api.options?.apiRoot).toBeUndefined();
  });
});
