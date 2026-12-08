'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { absenceMark } from '@/lib/master-hints';
import type { MasterRef } from '@/lib/references';
import { ABSENCE_KIND_LABELS } from '@/lib/roles';
import type { Absence, AbsenceKind } from '@/lib/staff';
import { addAbsenceAction, loadAbsencesAction, removeAbsenceAction } from './absence-actions';
import { callAction } from '@/lib/call-action';

/**
 * «Кого сегодня нет» — панель администратора.
 *
 * Одна строка на мастера, и в ней сразу СОСТОЯНИЕ, а не только кнопка: человек открывает эту панель с
 * вопросом «кто на месте?», а не с намерением что-то отметить. Отметка — второй шаг, и она
 * разворачивается прямо в строке того, про кого её ставят: список из четырёх имён и отдельная форма с
 * выбором имени — это лишний способ ошибиться именем.
 *
 * Состояние строк панель считает по СВОЕМУ списку отметок, а не по мастерам со страницы: страница
 * перерисуется после `revalidatePath`, но не в тот же момент, а строка обязана измениться сразу, иначе
 * человек нажмёт второй раз.
 */
/**
 * Покрывает ли отметка показанный день. Обе границы включительные — на границе стоит человек,
 * которого либо ждут на работу, либо нет (то же правило, что в `AbsencesService.list`).
 * `YYYY-MM-DD` сравнивается как строка: она сортируется хронологически.
 */
const covers = (a: Absence, day: string): boolean =>
  a.startsOn.slice(0, 10) <= day && day <= a.endsOn.slice(0, 10);

/** «2026-08-16» → «16.08». */
const humanDay = (iso: string): string => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('.');

export function AbsencesPanel({
  masters,
  date,
  onClose,
}: {
  masters: MasterRef[];
  date: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [absences, setAbsences] = useState<Absence[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [busyFor, setBusyFor] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /** Замок на время записи. Ref, а не состояние: он обязан сработать в том же такте, что и клик. */
  const inFlight = useRef(false);

  useEffect(() => {
    let live = true;
    loadAbsencesAction(date)
      .then((res) => {
        if (!live) return;
        if ('error' in res) setError(res.error);
        else setAbsences(res.absences);
      })
      // Действие может БРОСИТЬ (веб не дозвонился до сервера), а не вернуть `{error}`: без этого
      // панель вечно писала бы «Загрузка…» и молчала.
      .catch(() => {
        if (live) setError('Не удалось загрузить отметки — закройте панель и откройте ещё раз.');
      });
    return () => {
      live = false;
    };
  }, [date]);

  /**
   * Не смогли перечитать — НЕ стираем то, что показано. Строка, которая после успешной отметки вдруг
   * снова говорит «на месте», хуже устаревшей: человек нажмёт второй раз.
   */
  const reload = async () => {
    const res = await callAction(() => loadAbsencesAction(date));
    if ('error' in res) setError(res.error);
    else setAbsences(res.absences);
  };

  const mark = (userId: string, form: HTMLFormElement) => {
    // СИНХРОННО, до всякого React-состояния: `disabled` появится только со следующей отрисовкой, а
    // двойной клик (или Enter и клик) успевает раньше неё. API не отвергает второе отсутствие на те же
    // дни — вышли бы два, и «Снять» убрало бы одно, оставив невидимое второе.
    if (inFlight.current) return;
    inFlight.current = true;

    const data = new FormData(form);
    const str = (k: string) => {
      const v = data.get(k);
      return typeof v === 'string' ? v : '';
    };
    setError(null);
    setNotice(null);
    setBusyFor(userId);
    startTransition(async () => {
      try {
        // ВНУТРИ `try`: само действие тоже может БРОСИТЬ, а не вернуть `{error}` (веб не дозвонился до
        // API). Замок, оставшийся закрытым, — это панель, которая молча перестала отвечать на нажатия.
        const res = await callAction(() => addAbsenceAction({
          userId,
          kind: str('kind') as AbsenceKind,
          startsOn: str('startsOn'),
          endsOn: str('endsOn'),
          note: str('note'),
        }));
        if ('error' in res) setError(res.error);
        else {
          setOpenFor(null);
          const a = res.absence;
          if (covers(a, date)) {
            // Строка становится правдой ЗДЕСЬ, из ответа, а не после удачного перечитывания: не
            // удалось перечитать — человек всё равно видит отметку, а не приглашение поставить её
            // второй раз.
            setAbsences((prev) => [...(prev ?? []).filter((x) => x.userId !== userId), a]);
          } else {
            // Даты в форме открыты, и отметить можно НЕ ЭТОТ день. Тогда строка обязана остаться
            // «на месте» — она про показанный день, — но человек должен узнать, что запись прошла:
            // молчание он прочитает как «не сработало» и нажмёт ещё раз.
            setNotice(`Отмечено на ${humanDay(a.startsOn)}. На показанный день это не влияет.`);
          }
          // Пометка в шапке колонки и счётчик на кнопке живут на СЕРВЕРНОЙ странице — без этого они
          // остались бы вчерашней правдой до следующей навигации.
          router.refresh();
          await reload(); // сверка с сервером; своя строка уже стоит
        }
      } finally {
        // В `finally`, потому что перечитывание может не вернуть `{error}`, а БРОСИТЬ. Замок,
        // оставшийся закрытым, — это панель, которая молча перестала отвечать на нажатия.
        setBusyFor(null);
        inFlight.current = false;
      }
    });
  };

  const unmark = (userId: string, absenceId: string) => {
    if (inFlight.current) return;
    inFlight.current = true;

    setError(null);
    setNotice(null);
    setBusyFor(userId);
    startTransition(async () => {
      try {
        const res = await callAction(() => removeAbsenceAction(absenceId));
        if (res?.error) setError(res.error);
        else {
          setAbsences((prev) => (prev ?? []).filter((a) => a.id !== absenceId));
          router.refresh();
          await reload();
        }
      } finally {
        setBusyFor(null);
        inFlight.current = false;
      }
    });
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>Отсутствия</h2>
          <button className="btn small" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          <p className="faint" style={{ marginTop: 0 }}>
            Кто из мастеров не выйдет. Отмеченный подписан в календаре в свои дни, и при назначении на
            них система переспросит — но не запретит: человек выходит подменить, а отпуск отмечают и
            задним числом.
          </p>

          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="banner ok" role="status">
              <span aria-hidden>✓</span>
              <span>{notice}</span>
            </div>
          )}

          {absences === null ? (
            <p className="faint">Загрузка…</p>
          ) : masters.length === 0 ? (
            <p className="faint">Мастеров нет.</p>
          ) : (
            masters.map((m) => {
              const a = absences.find((x) => x.userId === m.id);
              const busy = pending && busyFor === m.id;
              return (
                <div className="absrow" key={m.id}>
                  <div className="absrow-body">
                    <div>
                      <b>{m.name}</b>{' '}
                      <span className={a ? 'muted' : 'faint'}>
                        · {a ? absenceMark(a) : 'на месте'}
                      </span>
                    </div>
                    {a?.note && <div className="muted">{a.note}</div>}

                    {openFor === m.id && (
                      <form
                        style={{ marginTop: '.5rem' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          mark(m.id, e.currentTarget);
                        }}
                      >
                        <div className="row">
                          <label className="fixed" style={{ flex: '1 1 8rem' }}>
                            Причина
                            <select name="kind" defaultValue="SICK">
                              {Object.entries(ABSENCE_KIND_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="fixed" style={{ flex: '1 1 8rem' }}>
                            С
                            {/* Показанный день, а не сегодняшний: администратор стоит в календаре на
                                том дне, про который и отмечает. */}
                            <input type="date" name="startsOn" defaultValue={date} required />
                          </label>
                          <label className="fixed" style={{ flex: '1 1 8rem' }}>
                            По
                            <input type="date" name="endsOn" />
                            <small className="faint">Пусто — один день.</small>
                          </label>
                        </div>
                        <label style={{ marginTop: '.4rem' }}>
                          Примечание
                          <input name="note" maxLength={500} />
                        </label>
                        <div className="segment" style={{ marginTop: '.5rem' }}>
                          <button className="btn small primary" type="submit" disabled={busy}>
                            {busy ? '…' : 'Отметить'}
                          </button>
                          <button className="btn small" type="button" onClick={() => setOpenFor(null)}>
                            Отмена
                          </button>
                        </div>
                      </form>
                    )}
                  </div>

                  <div className="absrow-actions">
                    {a ? (
                      <button
                        className="btn small"
                        type="button"
                        disabled={busy}
                        onClick={() => unmark(m.id, a.id)}
                      >
                        {busy ? '…' : 'Снять'}
                      </button>
                    ) : (
                      // Пока форма открыта, кнопки нет: она И ЕСТЬ эта форма. Две «Отметить» на одной
                      // строке — это вопрос «какая из них», которого быть не должно.
                      openFor !== m.id && (
                        <button className="btn small" type="button" onClick={() => setOpenFor(m.id)}>
                          Отметить
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </SheetBackdrop>
  );
}
