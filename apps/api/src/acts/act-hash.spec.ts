import { Prisma } from '@prisma/client';
import { canonicalActContent, contentHash, itemsFingerprint } from './act-hash';

const d = (s: string) => new Prisma.Decimal(s);

const baseContent = {
  orderId: 'order-1',
  kind: 'INTAKE',
  version: 1,
  sections: ['BODY', 'INTERIOR'],
  lines: [
    { serviceName: 'Покраска спойлера', price: d('12000.00'), qty: 1, position: 0 },
    { serviceName: 'Слепые зоны', price: d('8000.00'), qty: 2, position: 1 },
  ],
  defects: [
    { section: 'BODY', zone: 'front_bumper', kind: 'scratch', note: 'слева' },
    { section: 'INTERIOR', zone: 'rear_seat', kind: 'stain', note: null },
  ],
  discountAmount: d('0.00'),
};

describe('canonicalActContent', () => {
  it('is stable across runs', () => {
    expect(canonicalActContent(baseContent)).toBe(canonicalActContent(baseContent));
  });

  it('does not depend on the order the lines arrive in', () => {
    const shuffled = { ...baseContent, lines: [...baseContent.lines].reverse() };
    expect(contentHash(shuffled)).toBe(contentHash(baseContent));
  });

  it('does not depend on the order the defects arrive in', () => {
    const shuffled = { ...baseContent, defects: [...baseContent.defects].reverse() };
    expect(contentHash(shuffled)).toBe(contentHash(baseContent));
  });

  it('does not depend on the order the sections arrive in', () => {
    const shuffled = { ...baseContent, sections: ['INTERIOR', 'BODY'] };
    expect(contentHash(shuffled)).toBe(contentHash(baseContent));
  });

  it('renders money with two decimals, so 8000 and 8000.00 hash alike', () => {
    const same = {
      ...baseContent,
      lines: [
        { ...baseContent.lines[0], price: d('12000') },
        { ...baseContent.lines[1], price: d('8000') },
      ],
    };
    expect(contentHash(same)).toBe(contentHash(baseContent));
  });

  it.each([
    ['a renamed service', { lines: [{ ...baseContent.lines[0], serviceName: 'Покраска бампера' }, baseContent.lines[1]] }],
    ['a changed price', { lines: [{ ...baseContent.lines[0], price: d('12000.01') }, baseContent.lines[1]] }],
    ['a changed qty', { lines: [baseContent.lines[0], { ...baseContent.lines[1], qty: 3 }] }],
    ['a changed discount', { discountAmount: d('500.00') }],
    ['a new version', { version: 2 }],
    ['a different kind', { kind: 'ADDENDUM' }],
    ['a dropped defect', { defects: [baseContent.defects[0]] }],
    ['a changed defect note', { defects: [{ ...baseContent.defects[0], note: 'справа' }, baseContent.defects[1]] }],
  ])('changes when %s', (_label, patch) => {
    expect(contentHash({ ...baseContent, ...patch })).not.toBe(contentHash(baseContent));
  });

  it('distinguishes a null note from an empty one only if the render does', () => {
    // Both serialise to '' by design: an absent note and a blank note describe the same defect.
    const withEmpty = { ...baseContent, defects: [{ ...baseContent.defects[1], note: '' }, baseContent.defects[0]] };
    const withNull = { ...baseContent, defects: [{ ...baseContent.defects[1], note: null }, baseContent.defects[0]] };
    expect(contentHash(withEmpty)).toBe(contentHash(withNull));
  });
});

describe('itemsFingerprint', () => {
  const items = [
    { serviceId: 'svc-paint', price: d('12000.00'), qty: 1 },
    { serviceId: 'svc-blindspot', price: d('8000.00'), qty: 2 },
  ];

  it('ignores the order of the items', () => {
    expect(itemsFingerprint([...items].reverse(), d('0'))).toBe(itemsFingerprint(items, d('0')));
  });

  it('keeps both rows when one service appears twice at different prices', () => {
    const twice = [
      { serviceId: 'svc-paint', price: d('12000.00'), qty: 1 },
      { serviceId: 'svc-paint', price: d('9000.00'), qty: 1 },
    ];
    const once = [{ serviceId: 'svc-paint', price: d('12000.00'), qty: 1 }];
    expect(itemsFingerprint(twice, d('0'))).not.toBe(itemsFingerprint(once, d('0')));
  });

  it.each([
    ['the price moves by a kopeck', [{ ...items[0], price: d('12000.01') }, items[1]], d('0')],
    ['the quantity changes', [items[0], { ...items[1], qty: 3 }], d('0')],
    ['a service is swapped', [{ ...items[0], serviceId: 'svc-polish' }, items[1]], d('0')],
    ['work is appended', [...items, { serviceId: 'svc-dryclean', price: d('5000.00'), qty: 1 }], d('0')],
    ['the discount grows', items, d('1000.00')],
  ])('changes when %s', (_label, nextItems, discount) => {
    expect(itemsFingerprint(nextItems, discount)).not.toBe(itemsFingerprint(items, d('0')));
  });

  it('is unaffected by decimal spelling', () => {
    const spelled = [
      { serviceId: 'svc-paint', price: d('12000'), qty: 1 },
      { serviceId: 'svc-blindspot', price: d('8000.000'), qty: 2 },
    ];
    expect(itemsFingerprint(spelled, d('0'))).toBe(itemsFingerprint(items, d('0.00')));
  });

  /** The X-Trail in one assertion: two services at 12:00, four at 14:00. */
  it('detects the composition that grew mid-job', () => {
    const at1200 = itemsFingerprint(items, d('0'));
    const at1400 = itemsFingerprint(
      [...items, { serviceId: 'svc-dryclean', price: d('6000.00'), qty: 1 }, { serviceId: 'svc-polish', price: d('9000.00'), qty: 1 }],
      d('0'),
    );
    expect(at1400).not.toBe(at1200);
  });
});
