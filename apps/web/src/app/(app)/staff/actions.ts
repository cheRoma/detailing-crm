'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { Role } from '@/lib/roles';

/**
 * Hiring, and the two edits that follow it.
 *
 * The PASSWORD IS GENERATED HERE, and it is not an implementation detail — it is the whole point. Ask an
 * owner to invent a password for his new master and you get «12345678» on a sticky note under the
 * monitor. Generate it, show it once, and the worst case is he writes down something unguessable.
 *
 * Shown once, and only once: nothing stores it, the API keeps an argon2 hash, and there is no screen
 * anywhere that can print it again. Lost password ⇒ «Сбросить пароль», which mints a new one.
 */

/** Readable, unguessable, no ambiguous glyphs to misread out loud across a workshop. */
function generatePassword(): string {
  return randomBytes(9).toString('base64url');
}

export interface HirePayload {
  name: string;
  phone: string;
  role: Role;
}

/** On success returns the one and only copy of the password, for the screen to show the owner. */
export async function hireAction(payload: HirePayload): Promise<{ password: string } | { error: string }> {
  const password = generatePassword();
  try {
    await apiSend('/users', 'POST', { ...payload, password });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/staff');
  return { password };
}

export async function resetPasswordAction(id: string): Promise<{ password: string } | { error: string }> {
  const password = generatePassword();
  try {
    await apiSend(`/users/${id}`, 'PATCH', { password });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  return { password };
}

/**
 * Switch someone off, or back on. Never DELETE: a master is referenced by every order he ever touched
 * and by his payroll — removing the row would tear holes in finished history. Deactivating him only
 * closes the door: he cannot log in, and he stops appearing in pickers.
 *
 * The API refuses to let an owner deactivate himself or the last active owner. That rule lives there,
 * not here, because a rule enforced only by a screen holds only until someone bypasses the screen.
 */
export async function setActiveAction(id: string, active: boolean): Promise<{ error: string } | void> {
  try {
    await apiSend(`/users/${id}`, 'PATCH', { active });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/staff');
}
