'use server';

import { redirect } from 'next/navigation';
import { clearSession, readRefreshToken } from '@/lib/session';

/** Drop the session cookies and return to the login screen. */
export async function logout(): Promise<void> {
  // End THIS device's session in the API (other devices stay signed in). Best effort: an API that does
  // not answer must not keep anyone from leaving — the cookies go regardless, and an orphaned session
  // row dies on its own after 30 idle days.
  const refreshToken = await readRefreshToken();
  if (refreshToken) {
    await fetch(`${process.env.API_URL ?? 'http://localhost:3001'}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  }
  await clearSession();
  redirect('/login');
}
