'use client';

import { useActionState } from 'react';
import { login, type LoginState } from './actions';

const initial: LoginState = { error: null };

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(login, initial);

  return (
    <form action={action}>
      <input type="hidden" name="next" value={next} />

      <div>
        <label htmlFor="phone">Телефон</label>
        <input id="phone" name="phone" type="tel" autoComplete="username" placeholder="+7…" required autoFocus />
      </div>

      <div style={{ marginTop: '.8rem' }}>
        <label htmlFor="password">Пароль</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>

      {state.error && (
        <div className="banner err" style={{ marginTop: '.9rem' }} role="alert">
          {state.error}
        </div>
      )}

      <button className="btn primary" type="submit" disabled={pending} style={{ marginTop: '1rem', width: '100%' }}>
        {pending ? 'Входим…' : 'Войти'}
      </button>
    </form>
  );
}
