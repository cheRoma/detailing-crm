'use client';

import { useRef, useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { SHELF_STATES, SHELF_STATE_LABEL, type ShelfItem, type ShelfState } from '@/lib/shelf';
import { parseQtyInput, pluralPack, qty } from '@/lib/stock-format';
import { saveShelfItemAction, uploadShelfPhotoAction } from './shelf-actions';
import { callAction } from '@/lib/call-action';

/** The units a detailing shelf is counted in. Anything else an item already has is kept and offered too. */
const UNITS = ['л', 'мл', 'кг', 'шт', 'уп.'];
const PACKS = ['бутылка', 'канистра', 'банка', 'упаковка', 'флакон'];

/** Three decimals — what the API accepts and what the shelf is kept in (float noise would be a 400). */
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * A new item, or an edit of one — the same form. It is filled standing AT the shelf, one bottle after
 * another, so «Сохранить и следующая» keeps the shelf that was picked and clears the rest.
 *
 * Nothing typed is lost on a refusal: the error sits next to the buttons and the fields stay as they are.
 */
export function ShelfItemForm({
  item,
  shelves,
  onClose,
}: {
  item: ShelfItem | null;
  shelves: string[];
  onClose: () => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  // Two sources for one value: a shelf BUTTON, or the text typed into «другая». The text is state of
  // its own — derived from `shelf` it would empty itself the moment «1» matched a button, and «10» or
  // «шкаф у мойки» could never be typed. Typing takes over from the buttons; a button clears the text.
  const initialShelf = item ? item.shelf : (shelves[0] ?? null);
  const [picked, setPicked] = useState<string | null>(
    initialShelf === null || shelves.includes(initialShelf) ? initialShelf : null,
  );
  const [other, setOther] = useState(initialShelf !== null && !shelves.includes(initialShelf) ? initialShelf : '');
  const shelf = other.trim() ? other.trim() : picked;
  const pick = (s: string | null) => {
    setPicked(s);
    setOther('');
  };
  const [note, setNote] = useState(item?.shelfNote ?? '');
  const [state, setState] = useState<ShelfState>(item?.shelfState ?? 'ENOUGH');
  const [unit, setUnit] = useState(item?.unit ?? 'шт');
  // What the form opened with. A field the person did not touch is NOT sent — the same rule as the state
  // and the unit: the row may have changed since, and an old pack (or a legacy half-pack the API would
  // now refuse) must not ride along with a fix to the name.
  const [initial] = useState(() => {
    const min = Number(item?.minQty ?? 0);
    const size = Number(item?.packSize);
    const packed = Boolean(item?.packSize && item?.packUnit && size > 0);
    return {
      packUnit: item?.packUnit ?? '',
      packSize: item?.packSize ? qty(item.packSize).replace(/\s/g, '') : '',
      // The threshold is typed in PACKS when there is a pack («кончается, когда осталось ≤ 1 бутылки») and
      // stored in units (`minQty`). Shown back the same way.
      min: min > 0 ? qty(packed ? round3(min / size) : min).replace(/\s/g, '') : '',
    };
  });
  const [packUnit, setPackUnit] = useState(initial.packUnit);
  const [packSize, setPackSize] = useState(initial.packSize);
  const [minText, setMinText] = useState(initial.min);
  const unitChoices = item && !UNITS.includes(item.unit) ? [...UNITS, item.unit] : UNITS;
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  /**
   * Which row the next save writes to. Starts as the edited item (or none), and — the reason it is state —
   * becomes the NEW row's id when the item saved but its photo did not: pressing the button again must
   * retry the photo on that row, not create the same bottle a second time.
   */
  const [targetId, setTargetId] = useState<string | null>(item?.id ?? null);
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  const title = item ? 'Изменить позицию' : 'Новая позиция';
  const packName = packUnit.trim();
  const sizeTyped = packSize.trim() !== '';
  const size = sizeTyped ? parseQtyInput(packSize) : null;
  const packTouched = !item || packName !== initial.packUnit.trim() || packSize.trim() !== initial.packSize.trim();
  // The API wants the pack as a pair (`assertPackPair`): a name without a volume — or the reverse — is
  // half a pack, and the screen says so instead of letting the request bounce. Only once touched: a legacy
  // half-pack row stays saveable when the person is only fixing its name.
  const packHalf = packTouched && (packName === '') !== !sizeTyped;
  const sizeBad = packTouched && sizeTyped && !(size !== null && size > 0);
  const hasPack = packName !== '' && size !== null && size > 0;
  const minTyped = minText.trim() !== '';
  const min = minTyped ? parseQtyInput(minText) : null;
  const minBad = minTyped && min === null;
  // The threshold is stored in units, so a new pack SIZE changes what the same «1 бутылка» means — and only the
  // size: renaming «бутылка» to «флакон» must not re-derive the stored 1 l from the rounded 0,263 shown here
  // (it would come back as 0,999 l and a count of exactly 1 l would read «Есть» instead of «Кончается»).
  const sizeChanged = !item || size !== parseQtyInput(initial.packSize);
  const minTouched = !item || minText.trim() !== initial.min.trim() || sizeChanged;
  const ready = name.trim().length > 0 && !pending && !packHalf && !sizeBad && !minBad;

  const save = (next: boolean) =>
    start(async () => {
      setError(null);
      const res = await callAction(() => saveShelfItemAction(targetId, {
        name: name.trim(),
        shelf,
        shelfNote: note.trim() || null,
        // Editing sends the state ONLY if the person changed it here. The form was opened a while ago; a
        // master may have marked «Нет» since, and an old «Есть» would overwrite that mark — and, through
        // the API's transition rule, wipe a pending «Заказано» with it.
        ...(item && state === item.shelfState ? {} : { shelfState: state }),
        ...(item && unit === item.unit ? {} : { unit }),
        ...(packTouched ? { packUnit: hasPack ? packName : null, packSize: hasPack ? round3(size!) : null } : {}),
        ...(minTouched ? { minQty: min === null ? 0 : round3(hasPack ? min * size! : min) } : {}),
      }));
      if ('error' in res) {
        setError(res.error);
        return;
      }
      setTargetId(res.id);
      const picked = file.current?.files?.[0];
      if (picked) {
        const fd = new FormData();
        fd.set('file', picked);
        const up = await callAction(() => uploadShelfPhotoAction(res.id, fd));
        if ('error' in up) {
          setError(`Позиция сохранена, а фото — нет: ${up.error}. Нажмите кнопку ещё раз, чтобы повторить.`);
          return;
        }
      }
      if (!next) {
        onClose();
        return;
      }
      setCount((c) => c + 1);
      setTargetId(null);
      setName('');
      setNote('');
      setState('ENOUGH');
      // Unit and pack stay: the next bottle on the same shelf is usually the same kind of bottle.
      setMinText('');
      if (file.current) file.current.value = '';
      nameInput.current?.focus();
    });

  return (
    <SheetBackdrop onClose={onClose} label={title}>
      <form
        className="sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save(!item);
        }}
      >
        <div className="sheet-h">
          <h2>
            {title}
            {count > 0 && <span className="faint"> · заведено {count}</span>}
          </h2>
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b shelf-sheet">
          <label>
            {item?.photoId ? 'Новое фото (заменит прежнее)' : 'Фото'}
            <input ref={file} type="file" name="file" accept="image/*" capture="environment" />
          </label>

          <label>
            Название
            <input
              ref={nameInput}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={200}
              autoFocus={!item}
              placeholder="Полироль абразивная"
            />
          </label>

          <div>
            <span id="shelf-pick">Полка</span>
            <div className="shelf-shelves" role="group" aria-labelledby="shelf-pick">
              {shelves.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={shelf === s ? 'btn sel' : 'btn'}
                  aria-pressed={shelf === s}
                  onClick={() => pick(s)}
                >
                  {s}
                </button>
              ))}
              <button
                type="button"
                className={shelf === null ? 'btn sel' : 'btn'}
                aria-pressed={shelf === null}
                onClick={() => pick(null)}
              >
                Без полки
              </button>
            </div>
            <label>
              Другая полка или место
              <input
                value={other}
                onChange={(e) => setOther(e.target.value)}
                maxLength={40}
                placeholder="4, шкаф у мойки"
              />
            </label>
          </div>

          <label>
            Про тару (необязательно)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="перелито, мятая крышка" maxLength={200} />
          </label>

          <fieldset className="shelf-count">
            <legend>Как считаем</legend>
            <label>
              Единица
              <select value={unit} onChange={(e) => setUnit(e.target.value)} disabled={item?.counted}>
                {unitChoices.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
            {item?.counted && (
              <small className="faint">Нельзя сменить: остаток уже записан в «{item.unit}».</small>
            )}
            <div className="row">
              <label>
                Тара
                <input
                  value={packUnit}
                  onChange={(e) => setPackUnit(e.target.value)}
                  list="shelf-packs"
                  maxLength={40}
                  placeholder="бутылка"
                />
              </label>
              <label>
                Сколько в ней, {unit}
                <input
                  inputMode="decimal"
                  value={packSize}
                  onChange={(e) => setPackSize(e.target.value)}
                  placeholder="5"
                />
              </label>
            </div>
            <datalist id="shelf-packs">
              {PACKS.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            {packHalf && <small className="faint">Укажите и тару, и объём — или ни то, ни другое.</small>}
            {sizeBad && <small className="faint">Объём тары — число больше нуля, не больше трёх знаков после запятой.</small>}
            <label>
              «Кончается», когда осталось не больше, {hasPack ? pluralPack(5, packName) : unit} (необязательно)
              <input
                inputMode="decimal"
                value={minText}
                onChange={(e) => setMinText(e.target.value)}
                placeholder={hasPack ? '1' : ''}
              />
            </label>
            {minBad && <small className="faint">Порог — число, не больше трёх знаков после запятой.</small>}
          </fieldset>

          <div>
            <span id="shelf-now">Сейчас</span>
            <div className="shelf-seg" role="radiogroup" aria-labelledby="shelf-now">
              {SHELF_STATES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={state === s}
                  className={state === s ? 'btn sel' : 'btn'}
                  onClick={() => setState(s)}
                >
                  {SHELF_STATE_LABEL[s]}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="sheet-f">
          {!item && (
            <button type="submit" className="btn primary fixed" disabled={!ready}>
              {pending ? 'Сохраняем…' : 'Сохранить и следующая'}
            </button>
          )}
          <button
            type="button"
            className={item ? 'btn primary fixed' : 'btn fixed'}
            disabled={!ready}
            onClick={() => save(false)}
          >
            {pending ? 'Сохраняем…' : item ? 'Сохранить' : 'Сохранить и закрыть'}
          </button>
        </div>
      </form>
    </SheetBackdrop>
  );
}
