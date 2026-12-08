import { unstable_rethrow } from 'next/navigation';
import { actionFailureMessage } from './action-failure';

/**
 * Calls a server action from a client component and turns a THROW into the same `{ error }` the
 * caller already shows for an API refusal. Without it a dropped connection or a deploy under an open
 * tab escapes into the error boundary and wipes the sheet the person was typing in (see
 * `action-failure.ts` for the three causes and why each gets its own words).
 *
 * `redirect()` / `notFound()` inside an action travel as thrown control-flow errors; those are
 * rethrown untouched so navigation keeps working.
 *
 * Every imperative `await …Action(…)` in a client component goes through here, EXCEPT the two
 * additive paths that carry an `Idempotency-Key` (supplier payment, «Добавить работы»): they keep
 * their own `catch`, because there a repeat is SAFE and the honest advice is «press again», not
 * «check first». Wrapping them would swap the better sentence for a worse one. A form posting
 * straight to an action (`<form action={…}>` in a server component) cannot be wrapped; its failure
 * lands on `(app)/error.tsx`, which says the same things in Russian.
 */
export async function callAction<T>(work: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await work();
  } catch (err) {
    unstable_rethrow(err);
    console.error('server action failed', err);
    return { error: actionFailureMessage(err) };
  }
}

/** Narrowing helper for actions that return data rather than `{ error } | void`. */
export function isActionFailure(v: unknown): v is { error: string } {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { error?: unknown }).error === 'string';
}
