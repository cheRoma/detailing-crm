'use server';

import { redirect, RedirectType } from 'next/navigation';
import { ApiError, apiLogin } from '@/lib/api';
import { formString } from '@/lib/form-data';
import { safeNext, setSession } from '@/lib/session';

export interface LoginState {
  error: string | null;
}

/**
 * The token is minted here, on the server, and goes straight into an httpOnly cookie. It is never
 * serialised into the page, never returned to the client component, never touched by JavaScript.
 */
export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const phone = formString(form.get('phone')).trim();
  const password = formString(form.get('password'));
  const next = formString(form.get('next')) || '/';

  if (!phone || !password) return { error: 'Введите телефон и пароль' };

  try {
    await setSession(await apiLogin(phone, password));
  } catch (e) {
    // Everything else — a dead API, a bad gateway — must not read as "wrong password".
    if (e instanceof ApiError) return { error: e.message };
    return { error: 'Сервер не отвечает. Попробуйте ещё раз.' };
  }

  // Outside the try: `redirect` works by throwing, and catching it would swallow the navigation.
  // REPLACE, not push (a server action pushes by default): the login screen must leave the history,
  // or «Назад» from the page you came back to shows the login form again — Slava's loop, 20.11.2026.
  redirect(safeNext(next), RedirectType.replace);
}
