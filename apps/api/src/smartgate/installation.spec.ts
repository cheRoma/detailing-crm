import { smartgateInstalled } from './installation';

const existing = {
  SMARTGATE_BASE_URL: 'https://gate.invalid', SMARTGATE_LOGIN: 'test',
  SMARTGATE_PASSWORD: 'test', SMARTGATE_RESIDENT_ID: 'test',
};

it('omits the module on a clean or partly configured installation', () => {
  expect(smartgateInstalled({})).toBe(false);
  expect(smartgateInstalled({ SMARTGATE_BASE_URL: existing.SMARTGATE_BASE_URL })).toBe(false);
});

it('preserves existing installations and respects explicit overrides', () => {
  expect(smartgateInstalled(existing)).toBe(true);
  expect(smartgateInstalled({ ...existing, SMARTGATE_ENABLED: 'false' })).toBe(false);
  expect(smartgateInstalled({ SMARTGATE_ENABLED: 'true' })).toBe(true);
});
