'use client';

import { useState } from 'react';

/**
 * A value you have to hand to someone else: the client's act link, a new employee's password.
 *
 * It is a readonly INPUT and not just a button, and that is deliberate: `navigator.clipboard` needs a
 * secure context, so on plain http (or a locked-down browser) a lone button would silently do nothing.
 * The input is the fallback, and it is already on screen — select, copy, done.
 *
 * Shared rather than copied. The one time this project duplicated a component — the client/vehicle
 * picker — the two copies drifted, and the drift was not two bugs but one duplicate, twice.
 */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="row" style={{ marginTop: '.6rem' }}>
      <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-label={label} />
      <button
        type="button"
        className="btn fixed"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            setCopied(false); // no clipboard: the input above is the fallback, and it is already there
          }
        }}
      >
        {copied ? 'Скопировано' : 'Копировать'}
      </button>
    </div>
  );
}
