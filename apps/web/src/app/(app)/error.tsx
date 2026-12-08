'use client';

import { ErrorScreen } from '../error-screen';

/**
 * Catches everything under the CRM shell: a page that failed to render, a client crash, and a form
 * posting straight to a server action (`<form action={…}>` in a server component) whose request never
 * came back. The sidebar stays, so the person is not thrown out of the system — only this pane is
 * replaced. `unstable_retry` re-fetches the segment from the server, which is what «Повторить» means.
 */
export default function AppError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return <ErrorScreen error={error} retry={unstable_retry} />;
}
