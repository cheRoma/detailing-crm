import { decodeAction, encodeAction } from './dialog-state';

describe('callback_data codec', () => {
  it('round-trips an action with a cuid payload inside Telegram’s 64-byte budget', () => {
    const data = encodeAction('svc', 'clh1234567890abcdefghijklm');
    expect(Buffer.byteLength(data, 'utf8')).toBeLessThanOrEqual(64);
    expect(decodeAction(data)).toEqual({ kind: 'svc', value: 'clh1234567890abcdefghijklm' });
  });

  it('round-trips an ISO instant, whose own colons must survive the split', () => {
    // Единственный payload с двоеточиями внутри — время слота. Наивный split(':') на две части
    // отрезал бы «05:00:00.000Z», и бот записал бы клиента не туда, молча.
    const iso = '2027-03-15T05:00:00.000Z';
    const data = encodeAction('slot', iso);
    expect(Buffer.byteLength(data, 'utf8')).toBeLessThanOrEqual(64);
    expect(decodeAction(data)).toEqual({ kind: 'slot', value: iso });
  });

  it('round-trips an action with no payload', () => {
    expect(decodeAction(encodeAction('send'))).toEqual({ kind: 'send', value: '' });
  });

  it('round-trips a page number — the flat service list pages by 8, without categories', () => {
    expect(decodeAction(encodeAction('page', '2'))).toEqual({ kind: 'page', value: '2' });
  });

  it('rejects junk from a stale keyboard instead of guessing', () => {
    expect(decodeAction('')).toBeNull();
    expect(decodeAction('nonsense')).toBeNull();
    expect(decodeAction('cat:anything')).toBeNull(); // категорий нет — вид действия мёртв и не воскресает
    expect(decodeAction('svc')).toEqual({ kind: 'svc', value: '' }); // «svc» без значения — валидный вид, пустое значение
  });
});
