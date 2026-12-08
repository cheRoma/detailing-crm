import { ConfigService } from '@nestjs/config';
import { SmartgateService } from './smartgate.service';

function svc(env: Record<string, string | undefined>): SmartgateService {
  const config = { get: (k: string) => env[k] } as unknown as ConfigService;
  return new SmartgateService(config);
}
const ENV = {
  SMARTGATE_BASE_URL: 'https://sg.test',
  SMARTGATE_LOGIN: 'u',
  SMARTGATE_PASSWORD: 'p',
  SMARTGATE_RESIDENT_ID: 'res-1',
};

describe('SmartgateService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('enabled only when all env present', () => {
    expect(svc(ENV).enabled).toBe(true);
    expect(svc({ ...ENV, SMARTGATE_PASSWORD: undefined }).enabled).toBe(false);
  });

  it('issueVehicle logs in then posts resident_id + schedule_end_at, without one_time_pass', async () => {
    const fetchMock = jest.spyOn(global, 'fetch' as never).mockImplementation((async (url: string, _init: RequestInit) => {
      if (url.endsWith('/auth/login')) return { ok: true, status: 200, json: async () => ({ access_token: 'T' }) } as Response;
      return { ok: true, status: 200, json: async () => ({ id: 'veh-9' }) } as Response;
    }) as never);

    const id = await svc(ENV).issueVehicle({ plate: 'М000ХХ00', scheduleEndAt: 1784819004, driver: 'Иван', driverPhone: '+70000000000', comment: 'test' });
    expect(id).toBe('veh-9');
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const postCall = calls.find(([u]) => u.endsWith('/vehicles/'))!;
    const body = JSON.parse(postCall[1].body as string);
    expect(body.resident_id).toBe('res-1');
    expect(body.schedule_end_at).toBe(1784819004);
    expect(body.grz).toBe('М000ХХ00');
    expect('one_time_pass' in body).toBe(false);
  });

  it('re-logins once on 401', async () => {
    let calls = 0;
    jest.spyOn(global, 'fetch' as never).mockImplementation((async (url: string) => {
      if (url.endsWith('/auth/login')) return { ok: true, status: 200, json: async () => ({ access_token: 'T' + ++calls }) } as Response;
      return { ok: calls > 1, status: calls > 1 ? 200 : 401, json: async () => ({}) } as Response;
    }) as never);
    await expect(svc(ENV).revokeVehicle('veh-9')).resolves.toBeUndefined();
    expect(calls).toBe(2);
  });
});
