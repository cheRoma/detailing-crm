'use client';

import { useMemo, useRef, useState } from 'react';
import type { ServiceRef } from '@/lib/references';
import { groupServices, needsHeaders } from '@/lib/service-groups';

/**
 * Type-to-filter service picker for the order sheet. A studio's list runs to dozens of services, so the
 * flat <select> made the admin hunt for the one they wanted; here you type any part of the name and the
 * matches show, grouped by category. It keeps the `aria-label="Услуга"` the row had, so nothing that
 * reads the field by its label has to change.
 */
export function ServiceCombobox({
  services,
  value,
  onChange,
}: {
  services: ServiceRef[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selected = services.find((s) => s.id === value) ?? null;

  const groups = useMemo(() => groupServices(services, query), [services, query]);
  const headers = needsHeaders(groups);

  const pick = (s: ServiceRef) => {
    onChange(s.id);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="combobox">
      <input
        aria-label="Услуга"
        placeholder="Найти услугу…"
        value={open ? query : selected?.name ?? ''}
        onFocus={() => {
          if (blurTimer.current) clearTimeout(blurTimer.current);
          setOpen(true);
          setQuery('');
        }}
        onChange={(e) => {
          setOpen(true);
          setQuery(e.target.value);
        }}
        // Close after the click on a result has had a chance to land (see the mousedown note below).
        onBlur={() => {
          blurTimer.current = setTimeout(() => setOpen(false), 150);
        }}
      />
      {open && (
        <div className="picklist combobox-list">
          {groups.length === 0 ? (
            <div className="pickgroup faint">Ничего не найдено</div>
          ) : (
            groups.map(([cat, list]) => (
              <div key={cat}>
                {headers ? <div className="pickgroup">{cat}</div> : null}
                {list.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected={s.id === value}
                    className="pickitem"
                    // mousedown, not click: the input's onBlur fires first on a click and would tear the
                    // list down before the click resolved. mousedown beats blur, so the pick lands.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(s);
                    }}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
