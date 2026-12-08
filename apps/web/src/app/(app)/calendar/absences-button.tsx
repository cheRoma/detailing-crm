'use client';

import { useState } from 'react';
import type { MasterRef } from '@/lib/references';
import { AbsencesPanel } from './absences-panel';

/**
 * Дверь администратора к отсутствиям — в шапке календаря, рядом с «Заявками».
 *
 * Почему здесь, а не в карточке сотрудника: карточка OWNER-only (рядом с ней зарплаты всех), а
 * отмечает «Антон сегодня не вышел» тот, кто стоит у стойки и видит это первым. Право API дал ему
 * сразу, экрана не было — то есть права не было.
 *
 * Почему в шапке, а не кликом по колонке мастера: колонка есть только в дневном виде «Мастера». Этот
 * проект уже платил за кнопку, живущую в одном виде, — инбокс заявок был невидим в недельном.
 */
export function AbsencesButton({
  masters,
  date,
  awayCount,
}: {
  masters: MasterRef[];
  date: string;
  awayCount: number;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Без `primary`, в отличие от «Заявок», и это не мелочь: заявка — работа, которая ЖДЁТ, а
          отсутствие — просто факт про день. Кнопка, кричащая о факте, обесценивает ту, что кричит о
          деле. Число — потому что «сколько сегодня нет» и есть вопрос, с которым сюда идут. */}
      <button type="button" className="btn small" onClick={() => setOpen(true)}>
        Отсутствия{awayCount > 0 ? ` (${awayCount})` : ''}
      </button>

      {open && <AbsencesPanel masters={masters} date={date} onClose={() => setOpen(false)} />}
    </>
  );
}
