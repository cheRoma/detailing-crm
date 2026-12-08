import { Prisma } from '@prisma/client';
import { crossedBelow } from './low-stock';

const d = (n: string) => new Prisma.Decimal(n);

describe('crossedBelow', () => {
  const base = { minQty: d('5'), active: true };

  it('fires when the stock falls through the threshold', () => {
    expect(crossedBelow({ ...base, before: d('6'), after: d('4') })).toBe(true);
  });

  it('does not fire while the stock is merely still low', () => {
    // Второе списание подряд: уже были ниже порога — админу об этом уже сказали.
    expect(crossedBelow({ ...base, before: d('4'), after: d('3') })).toBe(false);
  });

  it('landing exactly ON the threshold is not low', () => {
    // lowStock() сравнивает строго: stockQty < minQty. Ровно порог — ещё не низкий остаток,
    // иначе бот сообщил бы о материале, которого нет на экране низких остатков.
    expect(crossedBelow({ ...base, before: d('6'), after: d('5') })).toBe(false);
  });

  it('falling FROM exactly the threshold is a crossing', () => {
    // Вторая половина той же границы: ровно на пороге ещё не низкий остаток, значит уход ниже —
    // настоящее пересечение, и о нём надо сказать. Иначе материал, простоявший на пороге, провалился
    // бы молча.
    expect(crossedBelow({ ...base, before: d('5'), after: d('4') })).toBe(true);
  });

  it('a threshold of zero means «не следим»', () => {
    expect(crossedBelow({ minQty: d('0'), active: true, before: d('1'), after: d('-3') })).toBe(false);
  });

  it('an archived material never alerts', () => {
    expect(crossedBelow({ ...base, active: false, before: d('6'), after: d('1') })).toBe(false);
  });

  it('growing stock never alerts', () => {
    expect(crossedBelow({ ...base, before: d('1'), after: d('9') })).toBe(false);
  });

  it('a write-off into the negative is still one crossing', () => {
    expect(crossedBelow({ ...base, before: d('6'), after: d('-2') })).toBe(true);
  });
});
