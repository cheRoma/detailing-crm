'use client';

import { useState } from 'react';

type Mode = 'NONE' | 'PER_PERIOD' | 'PER_SHIFT';

/**
 * «Как платим» + «Сумма оклада» — two fields that only make sense together.
 *
 * 19.11 Slava typed salaries for two masters and saved; both came out «без оклада». The select was
 * left on «Без оклада» (its default for someone who never had a salary), the server reads the mode
 * first and drops the sum, and the redirect reported success. The screen then said «оклада нет»,
 * which is exactly «не сохраняется».
 *
 * So the pair keeps itself consistent where the person is looking:
 *   · typing a sum while «Без оклада» is chosen switches to «Оклад в месяц» — visibly, in the same
 *     row. Month, not shift: it is the common case, and the select stays right there to change;
 *   · choosing «Без оклада» clears the sum, so the field cannot keep showing a number the save
 *     is about to ignore.
 * The server rule stays as it was («Без оклада» ⇒ no salary): that is how a salary is REMOVED.
 */
export function SalaryFields({ mode: initialMode, salary: initialSalary }: { mode: Mode; salary: string }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [salary, setSalary] = useState(initialSalary);

  return (
    <>
      <label className="fixed" style={{ flex: '1 1 12rem' }}>
        Как платим
        <select
          name="mode"
          value={mode}
          onChange={(e) => {
            const next = e.target.value as Mode;
            setMode(next);
            if (next === 'NONE') setSalary('');
          }}
        >
          <option value="NONE">Без оклада</option>
          <option value="PER_PERIOD">Оклад в месяц</option>
          <option value="PER_SHIFT">Оклад за смену</option>
        </select>
      </label>
      <label className="fixed" style={{ flex: '0 1 9rem' }}>
        Сумма оклада, ₽
        <input
          name="salary"
          inputMode="decimal"
          value={salary}
          onChange={(e) => {
            const v = e.target.value;
            setSalary(v);
            if (mode === 'NONE' && v.trim() !== '') setMode('PER_PERIOD');
          }}
        />
      </label>
    </>
  );
}
