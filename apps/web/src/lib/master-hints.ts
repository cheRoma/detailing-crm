import type { MasterRef } from './references';
import { ABSENCE_KIND_LABELS } from './roles';
import type { AbsenceKind } from './staff';

/**
 * Как подписать мастера в списке выбора — ОДИН хелпер на все места, где мастера выбирают.
 *
 * Две похожие подписи в двух файлах расходятся: этот проект уже платил за такое четырьмя копиями
 * денежных хелперов. Здесь цена расхождения меньше, но природа та же — в брони будет написано одно,
 * в заказе другое, и человек перестанет верить обоим.
 *
 * Помечаем ПОЛОЖИТЕЛЬНО — «умеет», — а не отрицательно. Разница не косметическая: пока в студии
 * никто ничего не отмечал (а в день выката это ровно так), ярлык «не отмечено» встал бы у КАЖДОГО и
 * перестал бы что-либо значить. Ярлык, который стоит везде, — это не подсказка, а фон.
 *
 * И два ярлыка говорят РАЗНОЕ, намеренно:
 *   · «умеет» — про НАШИ ДАННЫЕ: кто-то это отметил. Отсутствие ярлыка ничего не утверждает о
 *     человеке, поэтому запрещать на нём нельзя.
 *   · «в отпуске до …» — про РЕАЛЬНОСТЬ: его в этот день нет.
 */
/**
 * «отпуск до 07.08» — ОДНА формулировка на все места, где это пишут: список выбора мастера,
 * предупреждение перед назначением, шапка колонки календаря, панель отсутствий. Четыре места, где
 * одно и то же говорят четырьмя строками, — это четыре места, которые однажды разойдутся.
 */
export function absenceMark(absence: { kind: AbsenceKind; startsOn?: string; endsOn: string }): string {
  const what = ABSENCE_KIND_LABELS[absence.kind].toLowerCase();
  // «выходной до 23.11» про один день читается как опечатка: выходной и есть один день.
  if (absence.kind === 'DAY_OFF' && absence.startsOn?.slice(0, 10) === absence.endsOn.slice(0, 10)) return what;
  const until = absence.endsOn.slice(0, 10).split('-').reverse().slice(0, 2).join('.');
  return `${what} до ${until}`;
}

export function masterLabel(m: MasterRef): string {
  const marks: string[] = [];
  if (m.absence) marks.push(absenceMark(m.absence));
  if (m.canDo === true) marks.push('умеет');
  return marks.length ? `${m.name} — ${marks.join(', ')}` : m.name;
}

/** Есть ли повод переспросить перед назначением. Умение — не повод; отсутствие — повод. */
export function absenceWarning(m: MasterRef | undefined): string | null {
  if (!m?.absence) return null;
  return `${m.name}: ${absenceMark(m.absence)}. Всё равно назначить?`;
}
