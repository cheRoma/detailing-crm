/**
 * Ключ одной попытки человека — для заголовка `Idempotency-Key`.
 *
 * `crypto.randomUUID` есть только в защищённом контексте (HTTPS или localhost). Стенд на HTTPS, но
 * форма не должна падать на кнопке из-за того, что её открыли по голому IP в локальной сети: запасной
 * путь — `getRandomValues`, он есть везде. Формат ключа серверу безразличен, лишь бы 8–128 символов
 * из `[A-Za-z0-9_-]`.
 */
export function newAttemptKey(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Ключи попыток формы, ПО ЯЧЕЙКЕ НА КНОПКУ. Ключ живёт, пока человек повторяет то же самое (та же
 * кнопка, тот же набор), и сбрасывается только успехом ЭТОЙ кнопки. Одна общая ячейка на две кнопки
 * теряла ключ оборвавшейся попытки, стоило нажать соседнюю, — и повтор дописывал второй раз.
 */
export class AttemptKeys<K extends string> {
  private readonly slots = new Map<K, { payload: string; key: string }>();

  keyFor(what: K, payload: unknown): string {
    const p = JSON.stringify(payload);
    const slot = this.slots.get(what);
    if (slot && slot.payload === p) return slot.key;
    const key = newAttemptKey();
    this.slots.set(what, { payload: p, key });
    return key;
  }

  succeeded(what: K): void {
    this.slots.delete(what);
  }
}
