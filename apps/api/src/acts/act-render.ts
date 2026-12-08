import { vehicleTitle } from '../vehicles/vehicle-title';
import { DEFECT_KIND_LABELS, labelFor, SECTION_LABELS, ZONE_LABELS } from './inspection-zones';



/** No id: the page shows a picture, and the JSON is public. Nothing here needs a database handle. */
export interface RenderMedia {
  mime: string;
  url: string;
}

export interface RenderDefect {
  section: string;
  zone: string;
  kind: string;
  note: string | null;
  media: RenderMedia[];
}

export interface RenderLine {
  serviceName: string;
  price: string;
  qty: number;
}

export interface ActView {
  kind: string;
  version: number;
  sections: string[];
  contentHash: string | null;
  finalizedAt: Date | string | null;
  signedAt: Date | string | null;
  clientRefused: boolean;
  refusedAt: Date | string | null;
  lines: RenderLine[];
  defects: RenderDefect[];
  media: RenderMedia[];
  client: string;
  vehicle: { make: string; model: string | null; plate: string | null };
  discountAmount: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** The only way text reaches the page. Narrowed to what callers actually pass — an object here would
 * print as `[object Object]` on a client-facing document. */
export function esc(value: string | number | null | undefined): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const KIND_TITLES: Record<string, string> = {
  INTAKE: 'Акт приёма автомобиля',
  ADDENDUM: 'Дополнительное согласование работ',
  HANDBACK: 'Акт передачи автомобиля',
};

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

/** «10 июля 2026, 14:35» — Moscow, because that is where the studio and the client are. */
export function formatMoment(value: Date | string | null, timeZone = 'Europe/Moscow'): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const at = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${Number(at('day'))} ${MONTHS[Number(at('month')) - 1]} ${at('year')}, ${at('hour')}:${at('minute')}`;
}

/**
 * U+00A0 everywhere: «12 000 ₽» must never break across a line. Written as an escape on purpose —
 * an invisible literal in the source is a trap for whoever reads this next.
 */
const NBSP = '\u00A0';

export function money(value: string): string {
  const [whole, cents = '00'] = value.split('.');
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return cents === '00' ? `${spaced}${NBSP}₽` : `${spaced},${cents}${NBSP}₽`;
}

/**
 * Money is counted in kopecks, as `bigint`. A first cut used `number`, which is not "counting in
 * kopecks" — it is counting in floats with extra steps: `price` is Decimal(12,2), so one line of
 * 9 999 999 999.99 × 9009 already crosses 2^53 and renders a total off by a kopeck. The client signs
 * this number. It is exact or it is nothing.
 */
function centsOf(value: string): bigint {
  const negative = value.startsWith('-');
  const [whole, cents = '0'] = (negative ? value.slice(1) : value).split('.');
  const magnitude = BigInt(whole) * 100n + BigInt(cents.padEnd(2, '0').slice(0, 2));
  return negative ? -magnitude : magnitude;
}

function fromCents(n: bigint): string {
  const negative = n < 0n;
  const abs = negative ? -n : n;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** What this line costs in total, not per unit — otherwise the client must do the sum himself. */
export function lineTotal(price: string, qty: number): string {
  return fromCents(centsOf(price) * BigInt(qty));
}

function totalOf(lines: RenderLine[], discountAmount: string): string {
  const sum = lines.reduce((acc, l) => acc + centsOf(l.price) * BigInt(l.qty), 0n) - centsOf(discountAmount);
  return fromCents(sum > 0n ? sum : 0n);
}

function renderMedia(media: RenderMedia[]): string {
  if (media.length === 0) return '';
  const items = media
    .map((m) =>
      m.mime.startsWith('video/')
        ? `<video class="m" controls preload="metadata" src="${esc(m.url)}"></video>`
        : `<img class="m" loading="lazy" alt="Фотофиксация" src="${esc(m.url)}">`,
    )
    .join('');
  return `<div class="media">${items}</div>`;
}

function renderDefects(defects: RenderDefect[], sections: string[]): string {
  if (sections.length === 0 && defects.length === 0) return '';

  const bySection = new Map<string, RenderDefect[]>();
  for (const s of sections) bySection.set(s, []);
  for (const d of defects) bySection.set(d.section, [...(bySection.get(d.section) ?? []), d]);

  const blocks = [...bySection.entries()].map(([section, list]) => {
    const rows =
      list.length === 0
        ? '<p class="none">Повреждений не зафиксировано.</p>'
        : list
            .map(
              (d) => `<div class="defect">
        <div class="dh"><span class="zone">${esc(labelFor(ZONE_LABELS, d.zone))}</span>
          <span class="kind">${esc(labelFor(DEFECT_KIND_LABELS, d.kind))}</span></div>
        ${d.note ? `<p class="note">${esc(d.note)}</p>` : ''}
        ${renderMedia(d.media)}
      </div>`,
            )
            .join('');
    return `<section class="sect"><h2>${esc(labelFor(SECTION_LABELS, section))}</h2>${rows}</section>`;
  });

  return blocks.join('');
}


function renderStatus(act: ActView): string {
  if (act.signedAt) {
    return `<div class="status signed">
      <strong>Подписан клиентом</strong>
      <span>${esc(formatMoment(act.signedAt))}</span>
    </div>`;
  }
  if (act.clientRefused) {
    return `<div class="status refused">
      <strong>Клиент отказался подписывать акт${act.refusedAt ? ` ${esc(formatMoment(act.refusedAt))}` : ''}</strong>
      <span>Осмотр проведён без его участия, документ направлен ему этой ссылкой.
      Фотографии и видеозапись ниже сделаны до начала работ.</span>
    </div>`;
  }
  return `<div class="status pending">
    <strong>Ожидает подписи</strong>
    <span>Документ составлен ${esc(formatMoment(act.finalizedAt))} и направлен клиенту.</span>
  </div>`;
}

/**
 * Место для ручки. Появляется ТОЛЬКО на бумаге и только пока акт не подписан и не отклонён: клиенту,
 * подписавшему по ссылке, на листе печатается отметка с датой, и пустая линия рядом с ней
 * противоречила бы ей же.
 *
 * Это не декорация. Подписание в CRM устроено ПОД БУМАГУ: админ загружает фото подписанного акта
 * («Фото подписанного акта» → «Клиент подписал»), а расписаться на распечатке было негде — экран и
 * бумага расходились ровно в том месте, ради которого документ и печатают.
 *
 * Дата отдельной строкой: бумагу подписывают не всегда в день составления.
 */
function renderSignatures(act: ActView): string {
  if (act.signedAt || act.clientRefused) return '';
  return `<div class="signblock">
    <h2>Подписи сторон</h2>
    <div class="signrow"><span class="signlabel">Клиент</span><span class="signline"></span></div>
    <div class="signrow"><span class="signlabel">Представитель студии</span><span class="signline"></span></div>
    <div class="signrow"><span class="signlabel">Дата подписания</span><span class="signline"></span></div>
  </div>`;
}

export function renderActPage(act: ActView): string {
  const title = KIND_TITLES[act.kind] ?? 'Акт';
  const plate = act.vehicle.plate ? ` · ${esc(act.vehicle.plate)}` : '';
  // Через общий хелпер, а не шаблоном: модель необязательна, и «Toyota null» напечаталось бы на
  // документе, который клиент подписывает.
  const car = esc(vehicleTitle(act.vehicle));
  const total = totalOf(act.lines, act.discountAmount);
  const discount = centsOf(act.discountAmount) > 0n;

  const lines = act.lines
    .map(
      (l) => `<tr>
      <td>${esc(l.serviceName)}</td>
      <td class="qty">${l.qty > 1 ? `${esc(money(l.price))}${NBSP}×${esc(l.qty)}` : ''}</td>
      <td class="price">${esc(money(lineTotal(l.price, l.qty)))}</td>
    </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} · ${car}</title>
<style>
  :root{--ink:#1A1B19;--muted:#6B6E68;--faint:#9C9F98;--line:#E4E4E0;--bg:#FBFBFA;--card:#fff;
    --ok:#159A55;--ok-bg:#E6F5EC;--warn:#B77816;--warn-bg:#FBF1DE;--accent:#2F6BFF}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
  .wrap{max-width:44em;margin:0 auto;padding:1.5rem 1.1rem 3rem}
  header{margin-bottom:1.4rem}
  .eyebrow{font-size:.72rem;letter-spacing:.14em;text-transform:uppercase;color:var(--faint);font-weight:700}
  h1{font-size:1.5rem;line-height:1.2;margin:.4rem 0 .2rem}
  .car{color:var(--muted)}
  .meta{margin-top:.5rem;font-size:.85rem;color:var(--faint)}
  .status{display:flex;flex-direction:column;gap:.2rem;border-radius:10px;padding:.85rem 1rem;margin:1.2rem 0}
  .status strong{font-size:1rem}
  .status span{font-size:.88rem;line-height:1.5}
  .status.signed{background:var(--ok-bg);color:var(--ok)}
  .status.refused{background:var(--warn-bg);color:var(--warn)}
  .status.pending{background:#F0F1EE;color:var(--muted)}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem;margin:1.1rem 0}
  h2{font-size:1.05rem;margin:0 0 .7rem}
  table{width:100%;border-collapse:collapse}
  td{padding:.5rem 0;border-bottom:1px solid var(--line);vertical-align:top}
  tr:last-child td{border-bottom:none}
  td.qty{width:9em;color:var(--muted);text-align:right;white-space:nowrap;font-size:.85rem;font-variant-numeric:tabular-nums}
  td.price{width:8em;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  .totals{margin-top:.7rem;padding-top:.7rem;border-top:2px solid var(--line)}
  .trow{display:flex;justify-content:space-between;padding:.15rem 0}
  .trow.grand{font-size:1.15rem;font-weight:700;margin-top:.25rem}
  .trow .d{color:var(--muted)}
  .sect{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem;margin:1.1rem 0}
  .defect{padding:.75rem 0;border-bottom:1px solid var(--line)}
  .defect:last-child{border-bottom:none;padding-bottom:0}
  .defect:first-of-type{padding-top:0}
  .dh{display:flex;gap:.6rem;align-items:baseline;flex-wrap:wrap}
  .zone{font-weight:650}
  .kind{font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:var(--warn);font-weight:700}
  .note{margin:.35rem 0 0;color:var(--muted)}
  .none{margin:0;color:var(--faint)}
  .media{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.7rem}
  .media .m{width:150px;height:112px;object-fit:cover;border-radius:8px;border:1px solid var(--line);background:#EFEFEC}
  .hash{margin-top:1.6rem;font-size:.75rem;color:var(--faint);line-height:1.6}
  .hash b{color:var(--muted);font-weight:600}
  /* Only the hash breaks mid-token. Applying this to the block chopped Russian words in half. */
  .hash code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all}
  /* Место для подписи — только на бумаге, см. renderSignatures(). Без обратных кавычек в этом
     комментарии: он живёт ВНУТРИ шаблонной строки, и любая из них закрыла бы её посреди CSS. */
  .signblock{display:none}
  .signblock h2{margin:0 0 .9rem}
  .signrow{display:flex;align-items:flex-end;gap:.7rem;margin-top:1.1rem}
  .signlabel{white-space:nowrap;color:var(--muted);font-size:.9rem}
  .signline{flex:1;border-bottom:1px solid var(--ink);height:1.1rem}
  .print{margin-top:1.4rem;font-size:.85rem;color:var(--faint)}
  .print kbd{font:inherit;font-size:.8rem;background:#fff;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:.05rem .35rem}
  @media print{
    body{background:#fff}
    .print{display:none}
    .card,.sect,.status{break-inside:avoid;border-color:#ccc}
    .media .m{width:120px;height:90px}
    video{display:none}
    .signblock{display:block;break-inside:avoid;margin-top:1.6rem;padding-top:1rem;border-top:1px solid #ccc}
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="eyebrow">${esc(title)} · версия ${esc(act.version)}</div>
    <h1>${esc(act.client)}</h1>
    <div class="car">${car}${plate}</div>
    <div class="meta">Составлен ${esc(formatMoment(act.finalizedAt))}</div>
  </header>

  ${renderStatus(act)}

  <div class="card">
    <h2>Согласованные работы</h2>
    <table>${lines}</table>
    <div class="totals">
      ${discount ? `<div class="trow"><span class="d">Скидка</span><span class="d">−${esc(money(act.discountAmount))}</span></div>` : ''}
      <div class="trow grand"><span>Итого</span><span>${esc(money(total))}</span></div>
    </div>
  </div>

  ${act.media.length > 0 ? `<div class="card"><h2>Фото и видео при приёме</h2>${renderMedia(act.media)}</div>` : ''}

  ${renderDefects(act.defects, act.sections)}

  ${renderSignatures(act)}

  <!-- No script on this page, and the CSP forbids one. An evidence document is the last place to
       execute anything; a print button is not worth the exception. -->
  <div class="print">Распечатать: <kbd>Ctrl</kbd>+<kbd>P</kbd>, на Mac — <kbd>⌘</kbd>+<kbd>P</kbd></div>

  <div class="hash">
    <b>Контрольная сумма документа:</b> <code>${esc(act.contentHash ?? '')}</code><br>
    Документ неизменяем с момента составления. Любая правка состава работ создаёт новую версию,
    а эта остаётся такой, какой её видел клиент.
  </div>
</div>
</body>
</html>`;
}
