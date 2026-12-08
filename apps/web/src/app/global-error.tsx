'use client';

import './globals.css';
import { ErrorScreen } from './error-screen';

/**
 * Last line: the root layout itself (or the CRM shell) broke. Replaces the whole document, so it
 * brings its own `<html>`/`<body>` — this is the screen that used to be Next's English «This page
 * couldn't load».
 */
export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <html lang="ru">
      <body>
        <ErrorScreen error={error} retry={unstable_retry} />
      </body>
    </html>
  );
}
