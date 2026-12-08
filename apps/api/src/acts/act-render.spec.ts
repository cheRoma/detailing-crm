import { ActView, esc, formatMoment, lineTotal, money, renderActPage } from './act-render';

const base: ActView = {
  kind: 'INTAKE',
  version: 1,
  sections: ['BODY'],
  contentHash: 'abc123',
  finalizedAt: new Date('2026-07-10T09:00:00Z'),
  signedAt: null,
  clientRefused: false,
  refusedAt: null,
  lines: [{ serviceName: 'Покраска спойлера', price: '12000.00', qty: 1 }],
  defects: [],
  media: [],
  client: 'Петров',
  vehicle: { make: 'Nissan', model: 'X-Trail', plate: 'А123ВС77' },
  discountAmount: '0.00',
};

describe('esc', () => {
  it('neutralises every character that can leave a text node', () => {
    expect(esc(`<script>alert("x")</script>`)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(esc(`' onerror='alert(1)`)).toBe('&#39; onerror=&#39;alert(1)');
    expect(esc('a & b')).toBe('a &amp; b');
  });

  it('renders null and undefined as nothing, not as the words', () => {
    expect(esc(null)).toBe('');
    expect(esc(undefined)).toBe('');
  });
});

/**
 * Every field on this page is typed by an admin and read by an anonymous stranger. A document whose
 * entire purpose is to be trusted must not be a place to inject a script.
 */
describe('the page cannot be turned into a weapon', () => {
  it('escapes a client name', () => {
    const html = renderActPage({ ...base, client: '<img src=x onerror=alert(1)>' });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('escapes a service name', () => {
    const html = renderActPage({ ...base, lines: [{ serviceName: '</td><script>x</script>', price: '1.00', qty: 1 }] });
    expect(html).not.toContain('<script>x</script>');
  });

  it('escapes a defect note and a plate', () => {
    const html = renderActPage({
      ...base,
      vehicle: { make: 'A', model: 'B', plate: '"><script>1</script>' },
      defects: [{ section: 'BODY', zone: 'roof', kind: 'dent', note: '<b>жирный</b>', media: [] }],
    });
    expect(html).not.toContain('<script>1</script>');
    expect(html).not.toContain('<b>жирный</b>');
  });

  it('escapes a media url, which is a presigned string we did not author', () => {
    const html = renderActPage({
      ...base,
      media: [{ mime: 'image/png', url: 'https://x/y?a=1&b=2"onload="alert(1)' }],
    });
    expect(html).not.toContain('"onload="');
    expect(html).toContain('&amp;b=2&quot;onload=&quot;');
  });

  it('carries no script tag and no inline handler at all', () => {
    const html = renderActPage({ ...base, defects: [{ section: 'BODY', zone: 'hood', kind: 'chip', note: null, media: [] }] });
    expect(html).not.toMatch(/<script/i);
    // `content=` contains `ontent=`; an inline handler starts at an attribute boundary.
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });
});

describe('what the client actually reads', () => {
  it('names the zones and defects in Russian, not in our vocabulary', () => {
    const html = renderActPage({
      ...base,
      defects: [{ section: 'BODY', zone: 'front_bumper', kind: 'scratch', note: null, media: [] }],
    });
    expect(html).toContain('Передний бампер');
    expect(html).toContain('Царапина');
    expect(html).toContain('Кузов');
    expect(html).not.toContain('front_bumper');
  });

  it('shows an unknown zone verbatim rather than inventing a name', () => {
    const html = renderActPage({
      ...base,
      defects: [{ section: 'BODY', zone: 'spoiler_lip', kind: 'scratch', note: null, media: [] }],
    });
    expect(html).toContain('spoiler_lip');
  });

  it('says a section is clean instead of leaving it blank', () => {
    expect(renderActPage(base)).toContain('Повреждений не зафиксировано');
  });

  /** A refusal is a branch of his process, not an error. The page must not read like a failure. */
  it('explains the refusal and says the link itself is the delivery', () => {
    const html = renderActPage({ ...base, clientRefused: true, refusedAt: new Date('2026-07-10T10:00:00Z') });
    expect(html).toContain('отказался подписывать');
    expect(html).toContain('направлен ему этой ссылкой');
    expect(html).not.toContain('Ожидает подписи');
  });

  it('shows the signature when there is one', () => {
    const html = renderActPage({ ...base, signedAt: new Date('2026-07-10T12:35:00Z') });
    expect(html).toContain('Подписан клиентом');
    expect(html).toContain('10 июля 2026, 15:35'); // Moscow, not UTC
  });

  it('renders video as a player and a photo as an image', () => {
    const html = renderActPage({
      ...base,
      media: [
        { mime: 'video/mp4', url: 'https://s/v.mp4' },
        { mime: 'image/jpeg', url: 'https://s/p.jpg' },
      ],
    });
    expect(html).toContain('<video class="m" controls');
    expect(html).toContain('<img class="m" loading="lazy"');
  });

  /** «×2 — 8 000 ₽» reads as eight thousand. The client must not have to do the sum himself. */
  it('prices a line by its total, showing the unit price beside the quantity', () => {
    const html = renderActPage({ ...base, lines: [{ serviceName: 'Слепые зоны', price: '8000.00', qty: 2 }] });
    expect(html).toContain('16\u00A0000\u00A0₽'); // the line total
    expect(html).toContain('8\u00A0000\u00A0₽\u00A0×2'); // and how it got there
  });

  it('shows the discount and the total the client agreed to', () => {
    const html = renderActPage({
      ...base,
      lines: [
        { serviceName: 'Покраска', price: '12000.00', qty: 1 },
        { serviceName: 'Слепые зоны', price: '8000.00', qty: 2 },
      ],
      discountAmount: '3000.00',
    });
    expect(html).toContain('25\u00A0000\u00A0₽'); // 12000 + 16000 − 3000
    expect(html).toContain('−3\u00A0000\u00A0₽');
  });

  it('never prints a negative total, however large the discount', () => {
    const html = renderActPage({ ...base, discountAmount: '99999.00' });
    expect(html).toContain('0\u00A0₽');
    expect(html).not.toContain('−87');
  });

  it('carries the content hash, because that is what makes it a document', () => {
    expect(renderActPage(base)).toContain('abc123');
  });

  it('omits the plate separator when the car has no plate', () => {
    const html = renderActPage({ ...base, vehicle: { make: 'Nissan', model: 'X-Trail', plate: null } });
    expect(html).toContain('Nissan X-Trail');
    expect(html).not.toContain('X-Trail ·');
  });
});

describe('money is counted in kopecks, never in floats', () => {
  it('multiplies a line without drifting', () => {
    expect(lineTotal('0.10', 3)).toBe('0.30'); // 0.1*3 = 0.30000000000000004 in a float
    expect(lineTotal('8000.00', 2)).toBe('16000.00');
    expect(lineTotal('1234.56', 7)).toBe('8641.92');
  });

  /**
   * Found by Codex. The first cut counted kopecks in `number`, which is counting in floats with extra
   * steps: Decimal(12,2) times a large qty crosses 2^53 and the total lands a kopeck off. The client
   * signs this number.
   */
  it('stays exact past 2^53, where a double silently rounds', () => {
    expect(lineTotal('9999999999.99', 9009)).toBe('90089999999909.91');

    // The old arithmetic, pinned: it lands a kopeck high. The demonstration is sharper than that —
    // the correct value cannot even be written as a JS number literal, because parsing rounds it too.
    expect(String(Math.round(9999999999.99 * 100) * 9009)).toBe('9008999999990992');
    expect(String(999999999999n * 9009n)).toBe('9008999999990991');
  });

  it('keeps kopecks through the total', () => {
    const html = renderActPage({
      ...base,
      lines: [{ serviceName: 'a', price: '0.10', qty: 3 }],
      discountAmount: '0.05',
    });
    expect(html).toContain('0,25\u00A0₽');
  });
});

describe('formatting', () => {
  it('writes the date the way a person does, in Moscow time', () => {
    expect(formatMoment(new Date('2026-01-05T21:30:00Z'))).toBe('6 января 2026, 00:30');
  });

  it('groups thousands and drops empty kopecks', () => {
    expect(money('1234567.00')).toBe('1\u00A0234\u00A0567\u00A0₽');
    expect(money('1234.50')).toBe('1\u00A0234,50\u00A0₽');
    expect(money('999.00')).toBe('999\u00A0₽');
  });
});

describe('подпись на бумаге', () => {
  it('у неподписанного акта печатается место для подписи обеих сторон', () => {
    const html = renderActPage(base);
    expect(html).toContain('Подписи сторон');
    expect(html).toContain('Клиент');
    expect(html).toContain('Представитель студии');
    expect(html).toContain('Дата подписания');
  });

  /**
   * На экране пустые линии читались бы как незаполненная форма — а подпись там ставится кнопкой.
   * Поэтому блок объявлен скрытым и открывается только правилом печати.
   */
  it('и только на бумаге: на экране блок скрыт', () => {
    const html = renderActPage(base);
    expect(html).toContain('.signblock{display:none}');
    expect(html).toMatch(/@media print\{[\s\S]*\.signblock\{display:block/);
  });

  it('подписанному акту место для ручки не нужно — у него есть отметка о подписи', () => {
    const html = renderActPage({ ...base, signedAt: new Date('2026-07-11T10:00:00Z') });
    expect(html).not.toContain('Подписи сторон');
    expect(html).toContain('Подписан клиентом');
  });

  it('и отказавшемуся тоже: у отказа своя формулировка, а не пустая линия', () => {
    const html = renderActPage({ ...base, clientRefused: true, refusedAt: new Date('2026-07-11T10:00:00Z') });
    expect(html).not.toContain('Подписи сторон');
    expect(html).toContain('Клиент отказался подписывать акт');
  });
});
