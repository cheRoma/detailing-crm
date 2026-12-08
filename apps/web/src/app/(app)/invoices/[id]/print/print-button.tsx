'use client';

/**
 * `window.print()` behind a button, not a bare «нажмите Ctrl+P» instruction — the same call the act
 * card's `CopyField` makes for `navigator.clipboard`, kept in its own tiny client component for the
 * same reason: this route is otherwise a server component (it reads `getInvoice` straight from the
 * request), and `onClick` needs a browser.
 *
 * `(Ctrl+P)` rides in the label itself rather than a separate line of prose underneath it — the
 * shortcut is a hint for the one time the dialog gets dismissed by accident, not a second instruction
 * competing with the button for attention.
 */
export function PrintButton() {
  return (
    <button type="button" className="btn primary fixed noprint" onClick={() => window.print()}>
      Печать (Ctrl+P)
    </button>
  );
}
