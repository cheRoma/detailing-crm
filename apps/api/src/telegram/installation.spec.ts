import { installedModules } from '../installed-modules';

describe('Telegram installation', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = { ...original };
    delete process.env.TELEGRAM_ENABLED;
    delete process.env.TELEGRAM_BOT_TOKEN;
  });
  afterEach(() => { process.env = original; });

  it('is absent on a clean installation', () => {
    expect(installedModules()).toMatchObject({ telegram: false });
  });
  it('keeps existing bots unless explicitly disabled', () => {
    process.env.TELEGRAM_BOT_TOKEN = 'fixture';
    expect(installedModules()).toMatchObject({ telegram: true });
    process.env.TELEGRAM_ENABLED = 'false';
    expect(installedModules()).toMatchObject({ telegram: false });
  });
});
