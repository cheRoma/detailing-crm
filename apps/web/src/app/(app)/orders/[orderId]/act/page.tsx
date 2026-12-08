import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Act, KIND_LABELS, Vocabulary, getOrder, getVocabulary, isDraft, labelOf, listActs } from '@/lib/acts';
import { formatMoment, money, orderTotal } from '@/lib/format';
import { STATUS_LABELS } from '@/lib/orders';
import { ApiError } from '@/lib/api';
import { CopyField } from '@/app/copy-field';
import { carName } from '@/lib/vehicle';
import { publicLinks } from '@/lib/public-urls';
import {
  addDefect,
  createDraft,
  deleteDraft,
  finalizeAct,
  markSent,
  refuseAct,
  removeDefect,
  revokeShare,
  signAct,
  uploadActMedia,
  uploadDefectMedia,
} from './actions';

export const dynamic = 'force-dynamic'; // an act screen must never be served from a cache

export default async function ActPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ error?: string; kind?: string }>;
}) {
  const { orderId } = await params;
  const { error, kind } = await searchParams;

  let order, list, vocab: Vocabulary;
  try {
    [order, list, vocab] = await Promise.all([getOrder(orderId), listActs(orderId), getVocabulary()]);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const acts = [...list.acts].sort((a, b) => b.version - a.version);
  const draft = acts.find(isDraft);
  const hasIntake = acts.some((a) => a.kind === 'INTAKE' && !isDraft(a));
  // The booking sheet links «Акт приёма» / «Акт выдачи» straight here (20.11) and names the kind it
  // means. Honoured only when that kind can be created now; otherwise the old default stands.
  const fallbackKind = hasIntake ? 'ADDENDUM' : 'INTAKE';
  const defaultKind =
    kind === 'HANDBACK' || (kind === 'INTAKE' && !hasIntake) || (kind === 'ADDENDUM' && hasIntake) ? kind : fallbackKind;

  return (
    <main className="work">
      <header>
        <Link href="/orders" className="back">
          ← Все заказы
        </Link>
        <div className="faint">Заказ · {STATUS_LABELS[order.status]}</div>
        <h1 style={{ margin: '.3rem 0' }}>{order.client.name}</h1>
        <div className="muted">
          {carName(order.vehicle)}
          {order.vehicle.plate ? ` · ${order.vehicle.plate}` : ''}
        </div>
      </header>

      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {list.consentStale && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Состав работ изменился после согласия клиента.</b>
            Подписанный акт больше не описывает эту работу. Оформите доп-согласование.
          </span>
        </div>
      )}

      <section className="card">
        <div className="card-h">
          <h2>Работы в заказе</h2>
          <div className="right sum">Итого {money(orderTotal(order))}</div>
        </div>
        <div className="card-b">
          <table>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.service.name}</td>
                  <td className="num muted">{i.qty > 1 ? `×${i.qty}` : ''}</td>
                  <td className="num">{money(i.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {!draft && (
        <section className="card">
          <div className="card-h">
            <h2>Новый акт</h2>
          </div>
          <div className="card-b">
            <form action={createDraft.bind(null, orderId)} className="row">
              <div>
                <label htmlFor="kind">Тип</label>
                <select id="kind" name="kind" defaultValue={defaultKind}>
                  <option value="INTAKE" disabled={hasIntake}>
                    Акт приёма{hasIntake ? ' — уже есть' : ''}
                  </option>
                  <option value="ADDENDUM" disabled={!hasIntake}>
                    Доп-согласование{hasIntake ? '' : ' — нужен акт приёма'}
                  </option>
                  <option value="HANDBACK">Акт выдачи</option>
                </select>
              </div>
              <button className="btn primary fixed" type="submit">
                Создать черновик
              </button>
            </form>
          </div>
        </section>
      )}

      {acts.map((act) =>
        isDraft(act) ? (
          <DraftAct key={act.id} act={act} orderId={orderId} vocab={vocab} />
        ) : (
          <FinalizedAct key={act.id} act={act} orderId={orderId} vocab={vocab} />
        ),
      )}

      {acts.length === 0 && <p className="faint">Актов по этому заказу ещё нет.</p>}
    </main>
  );
}

function DefectRow({
  act,
  orderId,
  vocab,
  defect,
  editable,
}: {
  act: Act;
  orderId: string;
  vocab: Vocabulary;
  defect: Act['defects'][number];
  editable: boolean;
}) {
  const section = vocab.sections.find((s) => s.value === defect.section);
  return (
    <div className="defect">
      <div className="dh">
        <span className="zone">{labelOf(section?.zones ?? [], defect.zone)}</span>
        <span className="kind">{labelOf(vocab.defectKinds, defect.kind)}</span>
        {editable && (
          <span className="right">
            <form action={removeDefect.bind(null, orderId, act.id, defect.id)}>
              <button className="btn small danger" type="submit">
                Удалить
              </button>
            </form>
          </span>
        )}
      </div>
      {defect.note && <p className="muted" style={{ margin: '.3rem 0 0' }}>{defect.note}</p>}
      {editable && (
        <form
          action={uploadDefectMedia.bind(null, orderId, act.id, defect.id)}
          className="row"
          style={{ marginTop: '.5rem' }}
        >
          <input type="file" name="file" accept="image/*,video/*" required />
          <button className="btn small fixed" type="submit">
            Приложить фото/видео
          </button>
        </form>
      )}
    </div>
  );
}

function DraftAct({ act, orderId, vocab }: { act: Act; orderId: string; vocab: Vocabulary }) {
  return (
    <section className="card">
      <div className="card-h">
        <h2>
          {KIND_LABELS[act.kind]} · версия {act.version}
        </h2>
        <div className="right">
          <span className="pill draft">Черновик</span>
        </div>
      </div>
      <div className="card-b">
        <p className="faint" style={{ marginTop: 0 }}>
          Черновик можно править. После финализации документ становится неизменяемым: состав работ и
          дефекты замораживаются, и клиент увидит именно их.
        </p>

        <h3 style={{ fontSize: '13px', margin: '1rem 0 .4rem' }}>Дефекты</h3>
        {act.defects.length === 0 ? (
          <p className="faint">Пока не зафиксировано ни одного.</p>
        ) : (
          act.defects.map((d) => (
            <DefectRow key={d.id} act={act} orderId={orderId} vocab={vocab} defect={d} editable />
          ))
        )}

        <form action={addDefect.bind(null, orderId, act.id)} className="row" style={{ marginTop: '.9rem' }}>
          <div>
            <label htmlFor={`s-${act.id}`}>Секция</label>
            <select id={`s-${act.id}`} name="section" required>
              {vocab.sections.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`z-${act.id}`}>Зона</label>
            {/* Every zone of every section: the API rejects a mismatch, and a person picking
                «Крыша» under «Салон» is a mistake worth a clear 400 rather than a silent guess. */}
            <select id={`z-${act.id}`} name="zone" required>
              {vocab.sections.map((s) => (
                <optgroup key={s.value} label={s.label}>
                  {s.zones.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`k-${act.id}`}>Что именно</label>
            <select id={`k-${act.id}`} name="kind" required>
              {vocab.defectKinds.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`n-${act.id}`}>Заметка</label>
            <input id={`n-${act.id}`} name="note" maxLength={500} placeholder="слева, около 12 см" />
          </div>
          <button className="btn fixed" type="submit">
            Добавить
          </button>
        </form>

        <h3 style={{ fontSize: '13px', margin: '1.4rem 0 .4rem' }}>Общие фото и видео</h3>
        <form action={uploadActMedia.bind(null, orderId, act.id)} className="row">
          <input type="file" name="file" accept="image/*,video/*" required />
          <button className="btn fixed" type="submit">
            Загрузить
          </button>
        </form>

        <div className="row" style={{ marginTop: '1.4rem', justifyContent: 'space-between' }}>
          <form action={finalizeAct.bind(null, orderId, act.id)} className="fixed">
            <button className="btn primary" type="submit">
              Финализировать — документ станет неизменяемым
            </button>
          </form>
          <form action={deleteDraft.bind(null, orderId, act.id)} className="fixed">
            <button className="btn danger" type="submit">
              Удалить черновик
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

function FinalizedAct({ act, orderId, vocab }: { act: Act; orderId: string; vocab: Vocabulary }) {
  const url = `${publicLinks().actBase}/public/acts/${act.shareToken}`;
  const revoked = act.shareRevokedAt !== null;

  return (
    <section className="card">
      <div className="card-h">
        <h2>
          {KIND_LABELS[act.kind]} · версия {act.version}
        </h2>
        <div className="right">
          {act.signedAt ? (
            <span className="pill signed">Подписан</span>
          ) : act.clientRefused ? (
            <span className="pill refused">Клиент отказался</span>
          ) : (
            <span className="pill frozen">Ждёт подписи</span>
          )}
        </div>
      </div>

      <div className="card-b">
        <div className="faint">
          Составлен {formatMoment(act.finalizedAt)}
          {act.signedAt && ` · подписан ${formatMoment(act.signedAt)}`}
          {act.clientRefused && act.refusedAt && ` · отказ ${formatMoment(act.refusedAt)}`}
          {act.sentAt && ` · отправлен ${formatMoment(act.sentAt)}`}
        </div>

        <table style={{ marginTop: '.8rem' }}>
          <tbody>
            {act.lines.map((l) => (
              <tr key={l.position}>
                <td>{l.serviceName}</td>
                <td className="num muted">{l.qty > 1 ? `×${l.qty}` : ''}</td>
                <td className="num">{money(l.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {act.defects.length > 0 && (
          <div style={{ marginTop: '1rem' }}>
            {act.defects.map((d) => (
              <DefectRow key={d.id} act={act} orderId={orderId} vocab={vocab} defect={d} editable={false} />
            ))}
          </div>
        )}

        {!act.signedAt && !act.clientRefused && (
          <div className="row" style={{ marginTop: '1.2rem', alignItems: 'flex-end' }}>
            <form action={signAct.bind(null, orderId, act.id)} className="row" style={{ flex: '1 1 20rem' }}>
              <div>
                <label htmlFor={`sig-${act.id}`}>Фото подписанного акта</label>
                <input id={`sig-${act.id}`} type="file" name="file" accept="image/*" required />
              </div>
              <button className="btn primary fixed" type="submit">
                Клиент подписал
              </button>
            </form>
            <form action={refuseAct.bind(null, orderId, act.id)} className="fixed">
              <button className="btn" type="submit">
                Клиент отказался подписывать
              </button>
            </form>
          </div>
        )}

        {act.clientRefused && (
          <div className="banner stale" style={{ marginTop: '1rem' }}>
            <span aria-hidden>i</span>
            <span>
              <b>Отказ — не тупик.</b>
              Акт составлен, осмотр проведён. Отправьте клиенту ссылку: она и есть доказательство того,
              что вы показали ему машину до работ.
            </span>
          </div>
        )}

        {/* Печать — тот же документ, что видит клиент (те же печатные стили, то же место для подписи у
            неподписанного акта), но НЕ по клиентской ссылке: та пишет «клиент открыл акт», и
            распечатка за стойкой отвечала бы этой уликой за клиента. Здесь свой серверный маршрут,
            который спрашивает у API непишущий рендер.

            ВНЕ ветки «ссылка отозвана» намеренно: отзыв закрывает документ КЛИЕНТУ, а студии её же
            бумага остаётся нужна — например, чтобы переподписать акт на месте. */}
        <a
          className="btn small fixed"
          href={`/orders/${orderId}/act/print?actId=${act.id}`}
          target="_blank"
          rel="noopener"
          style={{ marginTop: '1.2rem', display: 'inline-block' }}
        >
          Открыть для печати
        </a>

        <h3 style={{ fontSize: '13px', margin: '1.4rem 0 .3rem' }}>Ссылка для клиента</h3>
        {revoked ? (
          <p className="faint">Ссылка отозвана {formatMoment(act.shareRevokedAt)}. Клиент её больше не откроет.</p>
        ) : (
          <>
            <CopyField value={url} label="Ссылка для клиента" />
            <div className="row" style={{ marginTop: '.6rem' }}>
              {!act.sentAt && (
                <form action={markSent.bind(null, orderId, act.id)} className="fixed">
                  <button className="btn small" type="submit">
                    Отметить как отправленную
                  </button>
                </form>
              )}
              <form action={revokeShare.bind(null, orderId, act.id)} className="fixed">
                <button className="btn small danger" type="submit">
                  Отозвать ссылку
                </button>
              </form>
            </div>
          </>
        )}

        {act.contentHash && (
          <p className="hash" style={{ marginTop: '1.2rem' }}>
            Контрольная сумма: {act.contentHash}
          </p>
        )}
      </div>
    </section>
  );
}
