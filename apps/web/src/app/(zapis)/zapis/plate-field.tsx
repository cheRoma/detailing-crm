'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isRuPlate, plateDisplay, plateEdit, plateRaw } from '@/lib/zapis-input';


export type PlateMode = 'ru' | 'other';
export interface PlateDrafts {
  mode: PlateMode;
  /** Russian plate, raw (no display space). */
  ru: string;
  /** Free text; `null` until the visitor first opens the other format (it then starts from what was typed). */
  other: string | null;
}
export const EMPTY_PLATE: PlateDrafts = { mode: 'ru', ru: '', other: null };

/** The API takes at most 12 characters (`OnlineBookingDto.plate`). */
const OTHER_MAX = 12;

/** What the booking sends for these drafts: the format on screen, never the hidden one. */
export function plateForBooking(d: PlateDrafts): string | undefined {
  const v = d.mode === 'ru' ? d.ru : (d.other ?? '').trim();
  return v || undefined;
}

export function PlateField({ drafts, onChange }: { drafts: PlateDrafts; onChange: (d: PlateDrafts) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  // Handlers read the latest drafts through a ref: the native `beforeinput` listener is attached once.
  const latest = useRef(drafts);
  useLayoutEffect(() => {
    latest.current = drafts;
  });
  const ru = drafts.mode === 'ru';

  // The input is uncontrolled ON PURPOSE: the value and the caret are set together, by hand, like the prototype.
  // A controlled value would put the caret at the end after every reformat (and on iOS, mid-composition).
  // Written on mount (coming back to the step) and on every format switch — the input itself stays the same element.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.value = drafts.mode === 'ru' ? plateDisplay(drafts.ru) : (drafts.other ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the mode decides what the field shows
  }, [drafts.mode]);

  const commit = (el: HTMLInputElement) => {
    const d = latest.current;
    if (d.mode === 'ru') {
      const e = plateEdit(el.value, el.selectionStart ?? el.value.length);
      if (el.value !== e.value) {
        el.value = e.value;
        el.setSelectionRange(e.caret, e.caret);
      }
      if (!e.raw || isRuPlate(e.raw)) setNote('');
      onChange({ ...d, ru: e.raw });
    } else {
      setNote('');
      onChange({ ...d, other: el.value });
    }
  };

  // Backspace/Delete next to the display space removes the character beyond it, not the space (which would just be
  // put back). Native `beforeinput` — React's onBeforeInput does not carry `inputType`.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onBefore = (e: InputEvent) => {
      if (latest.current.mode !== 'ru' || el.selectionStart !== el.selectionEnd) return;
      const at = el.selectionStart ?? 0;
      const backward = e.inputType === 'deleteContentBackward' && el.value[at - 1] === ' ';
      const forward = e.inputType === 'deleteContentForward' && el.value[at] === ' ';
      if (!backward && !forward) return;
      e.preventDefault();
      el.setRangeText('', backward ? at - 2 : at, backward ? at : at + 2, 'start');
      commit(el);
    };
    el.addEventListener('beforeinput', onBefore);
    return () => el.removeEventListener('beforeinput', onBefore);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- attached once; reads drafts through `latest`
  }, []);

  const toggle = () => {
    const el = ref.current;
    const d = latest.current;
    const shown = el?.value ?? '';
    setNote('');
    if (d.mode === 'ru') onChange({ ...d, mode: 'other', other: d.other ?? shown.slice(0, OTHER_MAX) });
    else onChange({ ...d, mode: 'ru', ru: d.ru });
  };

  const clear = () => {
    const el = ref.current;
    if (!el) return;
    el.value = '';
    setNote('');
    onChange(ru ? { ...latest.current, ru: '' } : { ...latest.current, other: '' });
    el.focus();
  };

  const value = ru ? drafts.ru : (drafts.other ?? '');
  const describedBy = ['z-plate-hint', note ? 'z-plate-note' : ''].filter(Boolean).join(' ');

  return (
    <div className="z-plate-block">
      <label className="z-plate-label" htmlFor="z-plate">
        Госномер <span className="z-opt">· по желанию</span>
      </label>
      <div className={`z-plate-wrap${ru ? '' : ' other'}`} id="z-plate-wrap">
        <input
          ref={ref}
          id="z-plate"
          name="plate"
          type="text"
          placeholder={ru ? 'А123ВС 777' : 'Например, 1234 AB-7'}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          maxLength={ru ? undefined : OTHER_MAX}
          aria-describedby={describedBy}
          aria-invalid={note ? true : undefined}
          onChange={(e) => {
            if ((e.nativeEvent as InputEvent).isComposing) return;
            commit(e.currentTarget);
          }}
          onCompositionEnd={(e) => commit(e.currentTarget)}
          onBlur={(e) => {
            const raw = plateRaw(e.currentTarget.value);
            if (latest.current.mode === 'ru' && raw && !isRuPlate(raw)) {
              setNote('Нужен номер вида А123ВС 77 или А123ВС 777. Для остальных выберите «Другой формат номера».');
            }
          }}
        />
        <div className="z-plate-reg" aria-hidden="true">
          <span>RUS</span>
          <span className="z-flag" />
        </div>
      </div>
      <div className="z-plate-tools">
        <p id="z-plate-hint" className="z-hint">
          {ru ? (
            <>Вводите подряд, вместе с регионом.<br />Русские или латинские буквы.</>
          ) : (
            'Введите как на табличке. Подойдут иностранные и нестандартные номера РФ.'
          )}
        </p>
        {value && (
          <button type="button" className="z-clear" aria-label="Очистить госномер" onClick={clear}>
            Очистить
          </button>
        )}
      </div>
      <button type="button" className="z-format" aria-controls="z-plate-wrap z-plate-hint" onClick={toggle}>
        {ru ? 'Другой формат номера' : 'Вернуться к номеру РФ'}
      </button>
      {/* Always rendered: a live region that appears together with its text is often not announced. */}
      <p id="z-plate-note" className="z-plate-note" aria-live="polite">
        {note}
      </p>
    </div>
  );
}
