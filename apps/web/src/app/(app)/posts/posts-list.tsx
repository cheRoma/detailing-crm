'use client';

import { useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import type { PostRef } from '@/lib/references';
import { createPost, setPostActive, updatePost } from './actions';

/**
 * «Посты» — the pool the calendar counts every booking against, editable at last without a developer.
 *
 * A post is not a name on a card, it is CAPACITY: how many cars of one kind the studio can hold at
 * once. So the screen leads with that fact per kind, not with a bare list — «Мойка — 2 поста,
 * одновременно до 2 машин» is the number an admin actually needs before he touches anything.
 *
 * Kind change and deactivation each risk a 409 from the API (PR #148, #159): a post pinned by a future
 * booking, or a pool that would shrink below the peak occupancy of future bookings of that kind. That
 * refusal is already the full Russian sentence a person needs — this screen shows it AS IS, next to
 * the post that triggered it, and never duplicates the check itself. The API owns the truth; the
 * screen only asks and reports.
 */

type Kind = 'WASH' | 'DETAILING';
const KINDS: Kind[] = ['WASH', 'DETAILING'];
const KIND_LABELS: Record<Kind, string> = { WASH: 'Мойка', DETAILING: 'Детейлинг' };

interface Draft {
  name: string;
  kind: Kind;
}

const draftOf = (p: PostRef): Draft => ({ name: p.name, kind: p.kind });

/**
 * «До 2 машин»: the noun after «до» takes the genitive, and «один» is the only cardinal that keeps a
 * singular genitive («до одной машины») — every other count, «до двух» through «до пяти» and beyond,
 * pushes the noun into the genitive PLURAL regardless of how many. So this is not the usual three-way
 * count plural (`lib/format.ts`'s `plural()`), it is a two-way one.
 */
const carsGenitive = (n: number): string => (n === 1 ? 'машины' : 'машин');

export function PostsList({ posts }: { posts: PostRef[] }) {
  const [editing, setEditing] = useState<{ post: PostRef | null; draft: Draft } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const active = posts.filter((p) => p.active);
  const inactive = posts.filter((p) => !p.active);

  const toggle = (p: PostRef) => {
    setPendingId(p.id);
    setRowErrors((prev) => {
      if (!(p.id in prev)) return prev;
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    start(async () => {
      const res = await setPostActive(p.id, !p.active);
      setPendingId(null);
      if (res?.error) setRowErrors((prev) => ({ ...prev, [p.id]: res.error }));
    });
  };

  return (
    <>
      <div className="views">
        <button
          className="btn primary"
          type="button"
          onClick={() => setEditing({ post: null, draft: { name: '', kind: 'DETAILING' } })}
        >
          ＋ Пост
        </button>
      </div>

      {KINDS.map((kind) => {
        const kindActive = active.filter((p) => p.kind === kind);
        const n = kindActive.length;
        return (
          <section className="tsec" key={kind}>
            <div className="tsec-h">
              <h2>{KIND_LABELS[kind]}</h2>
              <span className="n">{n}</span>
              <span className="why">
                {n === 0
                  ? 'нет включённых постов — такую машину сейчас поставить некуда'
                  : `одновременно до ${n} ${carsGenitive(n)}`}
              </span>
            </div>

            {kindActive.length === 0 ? (
              <div className="empty">
                {/* Two different facts, and the copy must not conflate them: no post of this kind
                    EXISTS yet, versus every post of it is sitting disabled below — «нет постов» would
                    be a lie in the second case, right above the section that lists them. */}
                <p className="muted">
                  {posts.some((p) => p.kind === kind)
                    ? 'Все посты этого типа отключены — включите один из списка «Отключены» ниже.'
                    : 'Постов пока нет — заведите первый кнопкой «＋ Пост» выше.'}
                </p>
              </div>
            ) : (
              <div className="card">
                <div className="card-b">
                  <table className="wide">
                    <thead>
                      <tr>
                        <th>Название</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {kindActive.map((p) => (
                        <Row
                          key={p.id}
                          post={p}
                          error={rowErrors[p.id]}
                          pending={pending && pendingId === p.id}
                          onEdit={() => setEditing({ post: p, draft: draftOf(p) })}
                          onToggle={() => toggle(p)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        );
      })}

      {/* Disabled posts, below the working pool — not gone, just out of it. They can still be switched
          back on, so they stay visible rather than vanishing into a screen nobody thinks to open. */}
      {inactive.length > 0 && (
        <section className="tsec" style={{ marginTop: '1.8rem' }}>
          <div className="tsec-h">
            <h2>Отключены</h2>
            <span className="n">{inactive.length}</span>
            <span className="why">не входят в пул — включите, чтобы вернуть</span>
          </div>
          <div className="card">
            <div className="card-b">
              <table className="wide">
                <thead>
                  <tr>
                    <th>Название</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {inactive.map((p) => (
                    <Row
                      key={p.id}
                      post={p}
                      error={rowErrors[p.id]}
                      pending={pending && pendingId === p.id}
                      onEdit={() => setEditing({ post: p, draft: draftOf(p) })}
                      onToggle={() => toggle(p)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {editing && (
        <Sheet
          post={editing.post}
          draft={editing.draft}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)}
        />
      )}
    </>
  );
}

function Row({
  post,
  error,
  pending,
  onEdit,
  onToggle,
}: {
  post: PostRef;
  error?: string;
  pending: boolean;
  onEdit: () => void;
  onToggle: () => void;
}) {
  return (
    <>
      <tr style={post.active ? undefined : { opacity: 0.55 }}>
        <td>
          {post.name}
          <span className="faint"> · {KIND_LABELS[post.kind]}</span>
        </td>
        <td className="right">
          <span className="row cellact">
            <button type="button" className="btn small" onClick={onEdit}>
              Править
            </button>
            <button
              type="button"
              className={`btn small${post.active ? ' danger' : ''}`}
              disabled={pending}
              onClick={onToggle}
            >
              {post.active ? 'Отключить' : 'Включить'}
            </button>
          </span>
        </td>
      </tr>
      {/* The refusal is shown RIGHT HERE, at the post it is about — not a page-wide banner that leaves
          an admin scanning six other rows to find which one it was about. */}
      {error && (
        <tr>
          <td colSpan={2}>
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

/** Create and edit are ONE sheet, same reason `services-list.tsx` gives: two forms for one object is
    how two forms start disagreeing. */
function Sheet({
  post,
  draft: initial,
  onClose,
  onSaved,
}: {
  post: PostRef | null;
  draft: Draft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const ready = draft.name.trim() !== '';

  const save = () => {
    const name = draft.name.trim();
    // An edit sends ONLY what the admin changed. Echoing the kind the sheet was opened with would
    // undo another admin's type change made meanwhile, or earn a 409 for a mere rename — the API
    // reads a present `kind` as «change the type» (the same echo #148 removed on the API side).
    const payload = post
      ? { ...(name !== post.name ? { name } : {}), ...(draft.kind !== post.kind ? { kind: draft.kind } : {}) }
      : { name, kind: draft.kind };
    if (post && Object.keys(payload).length === 0) {
      onClose();
      return;
    }
    start(async () => {
      const res = post ? await updatePost(post.id, payload) : await createPost({ name, kind: draft.kind });
      // On a refusal the sheet stays open with everything the admin typed still in it — a 409 here is
      // «стоят будущие записи», not a mistake to start over from.
      if (res?.error) setError(res.error);
      else onSaved();
    });
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{post ? 'Правка поста' : 'Новый пост'}</h2>
          <button className="btn small" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error && (
            <div className="banner err" role="alert" style={{ marginTop: 0 }}>
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <div className="row">
            <div>
              <label htmlFor="post-name">Название</label>
              <input
                id="post-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Детейлинг 7"
                autoFocus
              />
            </div>
          </div>

          <div className="sheet-s">Тип поста</div>
          <div className="row">
            <div className="segment fixed">
              <button
                type="button"
                className={`btn small ${draft.kind === 'WASH' ? 'sel' : ''}`}
                aria-pressed={draft.kind === 'WASH'}
                onClick={() => setDraft({ ...draft, kind: 'WASH' })}
              >
                Мойка
              </button>
              <button
                type="button"
                className={`btn small ${draft.kind === 'DETAILING' ? 'sel' : ''}`}
                aria-pressed={draft.kind === 'DETAILING'}
                onClick={() => setDraft({ ...draft, kind: 'DETAILING' })}
              >
                Детейлинг
              </button>
            </div>
          </div>
          {post && post.kind !== draft.kind && (
            <p className="faint" style={{ marginTop: '.4rem' }}>
              Сменится, только если на посте сейчас нет будущих записей — иначе система откажет и
              скажет, что перенести.
            </p>
          )}
        </div>

        <div className="sheet-f">
          <button className="btn primary fixed" type="button" onClick={save} disabled={!ready || pending}>
            {post ? 'Сохранить' : 'Завести'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
