import { Prisma } from '@prisma/client';
import { shelfTransition, shelfAlertText, shelfStateForStock, stockModeOf } from './shelf';

describe('shelfTransition', () => {
  it('ENOUGH → LOW announces LOW and keeps any order', () => {
    expect(shelfTransition('ENOUGH', 'LOW')).toEqual({ changed: true, announce: 'LOW', clearOrder: false });
  });
  it('LOW → OUT announces OUT', () => {
    expect(shelfTransition('LOW', 'OUT')).toEqual({ changed: true, announce: 'OUT', clearOrder: false });
  });
  it('the same state is no change and no message', () => {
    expect(shelfTransition('LOW', 'LOW')).toEqual({ changed: false, announce: null, clearOrder: false });
  });
  it('back to ENOUGH clears the order and says nothing', () => {
    expect(shelfTransition('OUT', 'ENOUGH')).toEqual({ changed: true, announce: null, clearOrder: true });
  });
  it('OUT → LOW is a change but not news', () => {
    expect(shelfTransition('OUT', 'LOW')).toEqual({ changed: true, announce: null, clearOrder: false });
  });
});

describe('shelfAlertText', () => {
  it('names shelf, note and who marked it', () => {
    expect(
      shelfAlertText({ name: 'Полироль', shelf: '3', shelfNote: 'бутылка 1 л', state: 'LOW', actorName: 'Саша' }),
    ).toBe('Кончается: Полироль\nПолка 3 · бутылка 1 л\nОтметил: Саша');
  });
  it('leaves out what is not filled in', () => {
    expect(shelfAlertText({ name: 'Воск', shelf: null, shelfNote: null, state: 'OUT', actorName: 'Дима' })).toBe(
      'Нет на складе: Воск\nОтметил: Дима',
    );
  });
});

describe('stockModeOf', () => {
  it('no settings row reads as ACCOUNTING — the same as the column default', () => {
    expect(stockModeOf(null)).toBe('ACCOUNTING');
  });
  it('reads the row when there is one', () => {
    expect(stockModeOf({ stockMode: 'SHELF' })).toBe('SHELF');
  });
});

describe('shelfStateForStock', () => {
  const d = (n: number) => new Prisma.Decimal(n);
  it('nothing left is OUT, threshold or not', () => {
    expect(shelfStateForStock(d(0), d(0))).toBe('OUT');
    expect(shelfStateForStock(d(-1), d(5))).toBe('OUT');
  });
  it('at or below a set threshold is LOW', () => {
    expect(shelfStateForStock(d(5), d(5))).toBe('LOW');
    expect(shelfStateForStock(d(4.999), d(5))).toBe('LOW');
  });
  it('above the threshold, or no threshold, is ENOUGH', () => {
    expect(shelfStateForStock(d(5.001), d(5))).toBe('ENOUGH');
    expect(shelfStateForStock(d(0.001), d(0))).toBe('ENOUGH');
  });
});
