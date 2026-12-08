import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface IssueVehicleInput {
  plate: string;
  scheduleEndAt: number; // utc seconds
  driver: string;
  driverPhone: string;
  comment: string;
}

/**
 * Изолированный клиент внешнего SmartGate API (FastAPI, https://appv2.smartgate.pro).
 *
 * Нативный `fetch` (Node 18+) — в репозитории нет axios/@nestjs/axios, и заводить их
 * ради одного внешнего сервиса не нужно. Токен кэшируется в памяти процесса и обновляется
 * один раз при первом запросе и один раз при 401 (SmartGate не отдаёт refresh-token, только
 * логин/пароль → access_token).
 *
 * Фича выключена (`enabled === false`), пока не заданы все четыре переменной окружения —
 * вызывающий код обязан проверять `enabled` перед тем, как звать методы этого сервиса.
 */
@Injectable()
export class SmartgateService {
  private readonly logger = new Logger(SmartgateService.name);
  private token: string | null = null;

  constructor(private readonly config: ConfigService) {}

  private get baseUrl() {
    return this.config.get<string>('SMARTGATE_BASE_URL');
  }
  private get login() {
    return this.config.get<string>('SMARTGATE_LOGIN');
  }
  private get password() {
    return this.config.get<string>('SMARTGATE_PASSWORD');
  }
  private get residentId() {
    return this.config.get<string>('SMARTGATE_RESIDENT_ID');
  }

  get enabled(): boolean {
    return Boolean(this.baseUrl && this.login && this.password && this.residentId);
  }

  private async authHeader(force = false): Promise<Record<string, string>> {
    if (!this.token || force) {
      const body = new URLSearchParams({ username: this.login!, password: this.password! });
      const res = await fetch(`${this.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!res.ok) {
        throw new Error(`SmartGate login failed: ${res.status}`);
      }
      const json = (await res.json()) as { access_token: string };
      this.token = json.access_token;
    }
    return { Authorization: `Bearer ${this.token}` };
  }

  /** fetch с одним релогином на 401. Бросает на !ok (включая повторный 401). */
  private async authed(path: string, init: RequestInit): Promise<Response> {
    const base = init.headers ?? {};
    let res = await fetch(`${this.baseUrl}${path}`, { ...init, headers: { ...base, ...(await this.authHeader()) } });
    if (res.status === 401) {
      res = await fetch(`${this.baseUrl}${path}`, { ...init, headers: { ...base, ...(await this.authHeader(true)) } });
    }
    if (!res.ok) {
      throw new Error(`SmartGate ${init.method ?? 'GET'} ${path} → ${res.status}`);
    }
    return res;
  }

  async issueVehicle(input: IssueVehicleInput): Promise<string> {
    const res = await this.authed('/vehicles/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grz: input.plate,
        resident_id: this.residentId,
        schedule_end_at: input.scheduleEndAt,
        driver: input.driver,
        driver_phone: input.driverPhone,
        comment: input.comment,
      }),
    });
    const v = (await res.json()) as { id: string };
    return v.id;
  }

  async revokeVehicle(smartgateVehicleId: string): Promise<void> {
    await this.authed(`/vehicles/${smartgateVehicleId}`, { method: 'DELETE' });
  }

  /** Проезды за окно [from,to] (utc-сек). Возвращает { grz, timestamp }. */
  async findArrivals(from: number, to: number): Promise<Array<{ grz: string; timestamp: number }>> {
    const res = await this.authed(`/passes/?timestamp_from=${from}&timestamp_to=${to}&limit=1000`, { method: 'GET' });
    const json = (await res.json()) as
      | Array<{ grz: string; timestamp: number }>
      | { items?: Array<{ grz: string; timestamp: number }> };
    const items = Array.isArray(json) ? json : (json.items ?? []);
    return items.map((p) => ({ grz: p.grz, timestamp: p.timestamp }));
  }
}
