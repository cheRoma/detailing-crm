'use client';

import { useEffect } from 'react';
import { actionFailureKind } from '@/lib/action-failure';

/**
 * Our replacement for Next's English «This page couldn't load». Shared by `(app)/error.tsx` (inside
 * the shell, sidebar stays) and `global-error.tsx` (the shell itself broke).
 *
 * The page cannot know whether the last action reached the server, so it says so and asks to CHECK
 * before repeating — a blind repeat is a second payment or a second booking. The one case where we do
 * know is a deploy under an open tab: Next refused the action before running it, and a reload is the
 * whole cure.
 */
export function ErrorScreen({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const kind = actionFailureKind(error);
  const reload = () => window.location.reload();

  return (
    <div className="card" role="alert" style={{ maxWidth: '34rem', margin: '3rem auto', padding: '1.5rem' }}>
      <h1 style={{ fontSize: '1.25rem', margin: '0 0 .6rem' }}>
        {kind === 'stale' ? 'CRM обновилась' : kind === 'offline' ? 'Нет связи с сервером' : 'Страница не загрузилась'}
      </h1>
      <p style={{ margin: '0 0 .6rem' }}>
        {kind === 'stale'
          ? 'Пока страница была открыта, вышла новая версия. Обновите страницу — последнее действие до сервера не дошло, его можно повторить.'
          : kind === 'offline'
            ? 'Похоже, пропал интернет. Когда связь вернётся, нажмите «Повторить».'
            : 'Что-то пошло не так на нашей стороне. Нажмите «Повторить» — обычно этого хватает.'}
      </p>
      {kind !== 'stale' && (
        <p className="muted" style={{ margin: '0 0 1rem' }}>
          Если перед этим вы что-то сохраняли — оплату, запись, приход, — сначала проверьте, прошло ли
          это, и только потом повторяйте, иначе получится дубль.
        </p>
      )}
      <div className="row" style={{ gap: '.5rem' }}>
        {kind === 'stale' ? (
          <button type="button" className="btn primary" onClick={reload}>
            Обновить страницу
          </button>
        ) : (
          <>
            <button type="button" className="btn primary" onClick={retry}>
              Повторить
            </button>
            <button type="button" className="btn" onClick={reload}>
              Обновить страницу
            </button>
          </>
        )}
      </div>
      {error.digest && (
        <p className="faint" style={{ margin: '1rem 0 0', fontSize: '.8rem' }}>
          Код для разработчика: {error.digest}
        </p>
      )}
    </div>
  );
}
