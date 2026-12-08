'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { ApiError, apiSend, apiUpload } from '@/lib/api';
import { formString } from '@/lib/form-data';
import { formatDate } from '@/lib/format';
import { cardStatementRange, statementDetailHref } from '@/lib/payroll-statement';

/**
 * Правки карточки сотрудника.
 *
 * Каждая — отдельным действием, а не одной формой на всё: сведения о человеке, набор навыков и
 * отметка отсутствия происходят в разное время и по разным поводам. Общая кнопка «Сохранить» на три
 * такие вещи означала бы, что отметка о прогуле уезжает вместе с правкой дня рождения.
 */

function back(id: string, error?: string, month?: string): never {
  const p = new URLSearchParams();
  if (error) p.set('error', error);
  // Период переживает возврат: иначе отметка аванса за июнь выкидывала бы владельца в текущий месяц,
  // и он решил бы, что аванс не записался. `ГГГГ-ММ-ДД` — это неделя (её понедельник), `ГГГГ-ММ` — месяц.
  if (month) p.set(/^\d{4}-\d{2}-\d{2}$/.test(month) ? 'week' : 'month', month);
  const qs = p.toString();
  redirect(`/staff/${id}${qs ? `?${qs}` : ''}`);
}

function blockedPeriod(id: string, period: string, shifts: number | null, error: ApiError): never {
  const { from, to } = error.extra ?? {};
  const range = typeof from === 'string' && typeof to === 'string'
    ? { from, to } : cardStatementRange(period.slice(0, 7), period.length === 10 ? period : null);
  const params: Record<string, string> = { review: 'required' };
  if (shifts !== null) params.shifts = String(shifts);
  revalidatePath('/staff/payroll', 'layout');
  redirect(statementDetailHref(id, range, params));
}

/** Сведения о человеке: должность и даты. Имя и телефон правятся на списке, вместе с ролью и доступом. */
export async function updateDetails(id: string, formData: FormData): Promise<void> {
  const value = (key: string) => {
    const raw = formData.get(key);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  };
  try {
    await apiSend(`/users/${id}`, 'PATCH', {
      position: value('position'),
      // Пустая дата — это «не знаем», и она ОЧИЩАЕТ поле, а не оставляет прежнее. Форма говорит
      // «пусто = неизвестно»; если бы пустое поле просто не отправлялось, ошибочно введённую дату
      // нельзя было бы убрать никак, а экран продолжал бы обещать обратное.
      birthDate: value('birthDate'),
      hiredAt: value('hiredAt'),
    });
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  revalidatePath('/staff');
  back(id);
}

/**
 * Набор навыков ЦЕЛИКОМ — то, что человек видит на экране. Частичное применение оставило бы галочки,
 * которых он там не оставлял.
 */
export async function updateSkills(id: string, formData: FormData): Promise<void> {
  const serviceIds = formData.getAll('serviceIds').filter((v): v is string => typeof v === 'string');
  try {
    await apiSend(`/users/${id}/skills`, 'PUT', { serviceIds });
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  back(id);
}

/** Отметить отсутствие. Права шире, чем у карточки: это умеет и администратор — см. модуль absences. */
export async function addAbsence(id: string, formData: FormData): Promise<void> {
  const str = (key: string) => {
    const raw = formData.get(key);
    return typeof raw === 'string' ? raw.trim() : '';
  };
  try {
    await apiSend('/absences', 'POST', {
      userId: id,
      kind: str('kind'),
      startsOn: str('startsOn'),
      // Пустой конец означает «один день»: человек, отмечающий сегодняшний прогул, не должен вводить
      // одну и ту же дату дважды.
      endsOn: str('endsOn') || str('startsOn'),
      ...(str('note') ? { note: str('note') } : {}),
    });
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  revalidatePath('/calendar');
  back(id);
}

/** Снять отметку — поставленное по ошибке не должно жить вечно. */
export async function removeAbsence(id: string, absenceId: string): Promise<void> {
  try {
    await apiSend(`/absences/${absenceId}`, 'DELETE');
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  revalidatePath('/calendar');
  back(id);
}

/**
 * Фотография сотрудника.
 *
 * Отдельным действием, как и всё в этой карточке: фото меняют не тогда же, когда правят должность.
 * Одна на человека — прежняя заменяется, а не копится.
 */
export async function uploadPhoto(id: string, formData: FormData): Promise<void> {
  const file = formData.get('file');
  // Пустой выбор — не ошибка, просто ничего не делаем: человек открыл диалог и передумал.
  if (!(file instanceof File) || file.size === 0) back(id);
  try {
    await apiUpload(`/users/${id}/photo`, file as File);
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  revalidatePath('/staff');
  back(id);
}

/**
 * Деньги. Три действия, и все три — отдельные, как и всё в этой карточке.
 *
 * Ни одно из них не считает сумм. Аванс — это то число, которое владелец ввёл; закрытие месяца
 * начисляет столько, сколько посчитал API по тому же окну, что показала витрина. Складывать здесь
 * нечего, и это намеренно: второе место, где складываются деньги, — то, чего этот заход избегает.
 */

/** Отметить выданный аванс. За месяц их может быть несколько — это не «поле», а событие. */
export async function addAdvance(id: string, month: string, formData: FormData): Promise<void> {
  const raw = formString(formData.get('amount')).trim().replace(',', '.');
  const amount = Number(raw);
  // Проверяем здесь, чтобы человек увидел причину, а не «Bad Request» от валидатора.
  if (!raw || !Number.isFinite(amount) || amount <= 0) {
    back(id, 'Сумма аванса должна быть больше нуля.', month);
  }
  const note = formString(formData.get('note')).trim();
  try {
    await apiSend('/payroll/adjustments', 'POST', {
      userId: id,
      type: 'ADVANCE',
      amount: Math.round(amount * 100) / 100,
      ...(note ? { note } : {}),
    });
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message, month);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  back(id, undefined, month);
}

/**
 * Закрыть месяц: свести начисленное в один свод.
 *
 * Месяц уходит на API строкой «2026-07», а не парой дат: границы календарного месяца обязаны
 * считаться в одном месте, и это место — API. Считай их веб, у месяца было бы два определения, и
 * «к выплате» на экране однажды разошлось бы с начисленным в своде.
 *
 * Число смен — не аргумент формы, а то, что уже стоит в адресе и по чему посчитана витрина. Пока
 * оно вводилось прямо в форму сведения, экран показывал оклад по нулю смен, а необратимое сведение
 * начисляло ставку × введённое: владелец видел одно, а выплачивал другое.
 */
export async function closeMonth(id: string, month: string, shifts: number | null): Promise<void> {
  try {
    await apiSend('/payroll/payouts/close-month', 'POST', {
      userId: id,
      month,
      // ТО ЖЕ число, по которому посчитана витрина: оно пришло из адреса страницы, а не из
      // отдельного поля рядом с кнопкой. Два поля разошлись бы, и владелец выплатил бы не то,
      // что видел за секунду до нажатия.
      ...(shifts === null ? {} : { shiftsCount: shifts }),
    });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'PAYROLL_REVIEW_REQUIRED') blockedPeriod(id, month, shifts, e);
    if (e instanceof ApiError) back(id, e.message, month);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  back(id, undefined, month);
}

/** Отметить, что свод выдан на руки. Сумма — та, что реально отдали, поэтому её вводят. */
export async function payPayout(id: string, month: string, payoutId: string, formData: FormData): Promise<void> {
  const raw = formString(formData.get('paid')).trim().replace(',', '.');
  const paid = Number(raw);
  if (!raw || !Number.isFinite(paid) || paid < 0) {
    back(id, 'Выплаченная сумма не может быть отрицательной.', month);
  }
  try {
    await apiSend(`/payroll/payouts/${payoutId}/pay`, 'POST', { paid: Math.round(paid * 100) / 100 });
  } catch (e) {
    if (e instanceof ApiError) back(id, e.message, month);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  back(id, undefined, month);
}

/**
 * Условия оплаты: оклад и его единица.
 *
 * Три состояния оклада, и форма умеет выразить все три. «Без оклада» шлёт `salary: null` — это
 * СНИМАЕТ оклад, а не молчит: человека переводят с оклада на процент, и если бы пустое поле просто
 * не отправлялось, оклад продолжал бы начисляться, а экран обещал бы обратное.
 *
 * Месяц действия ОБЯЗАТЕЛЕН и не берётся молча «сегодняшним»: условия версионированы, и человек,
 * меняющий оклад, должен видеть, с какого месяца он поедет. Прошлое при этом не переписывается —
 * API отказывает, если месяц уже сведён.
 */
export async function updatePayTerms(id: string, formData: FormData): Promise<void> {
  const mode = formString(formData.get('mode'));
  const raw = formString(formData.get('salary')).trim().replace(',', '.').replace(/\s/g, '');
  const month = formString(formData.get('month')).trim();
  // Открыта неделя — возврат на неё; иначе на месяц, условия которого правили.
  const returnWeek = formString(formData.get('returnWeek')).trim();
  const returnTo = /^\d{4}-\d{2}-\d{2}$/.test(returnWeek) ? returnWeek : month;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    back(id, 'Укажите месяц, с которого действуют условия.');
  }

  // % от «осталось студии» (администратору). Пусто — не получает; поле отправляется всегда, поэтому
  // очистить его значит снять процент с этого месяца.
  const pctRaw = formString(formData.get('studioPct')).trim().replace(',', '.');
  const pct = pctRaw === '' ? null : Number(pctRaw);
  if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) {
    back(id, 'Процент от того, что осталось студии, — число от 0 до 100.', returnTo);
  }
  let body: { month: string; salary: number | null; salaryUnit?: 'PER_PERIOD' | 'PER_SHIFT'; studioProfitPct?: number | null };
  if (mode === 'NONE') {
    body = { month, salary: null };
  } else {
    const salary = Number(raw);
    if (!raw || !Number.isFinite(salary) || salary <= 0) {
      back(id, 'Укажите сумму оклада больше нуля — или выберите «Без оклада».', returnTo);
    }
    body = { month, salary: Math.round(salary * 100) / 100, salaryUnit: mode === 'PER_SHIFT' ? 'PER_SHIFT' : 'PER_PERIOD' };
  }

  body.studioProfitPct = pct === null || pct === 0 ? null : Math.round(pct * 100) / 100;
  try {
    await apiSend(`/payroll/profiles/${id}`, 'PUT', body);
  } catch (e) {
    // Месяц несут и ОТКАЗЫ: без него исправленная попытка ушла бы уже в другой месяц — экран
    // вернулся бы к текущему, а человек продолжил бы править «тот же», не заметив подмены.
    if (e instanceof ApiError) back(id, e.message, returnTo);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  // Возврат НА ТОТ ЖЕ месяц: иначе правка июньских условий отбрасывала бы владельца в июль, и он не
  // увидел бы результата там, где его делал.
  back(id, undefined, returnTo);
}

export async function saveMasterRate(
  id: string,
  _previous: { error: string; saved: string },
  formData: FormData,
): Promise<{ error: string; saved: string }> {
  const mode = formString(formData.get('mode'));
  const effectiveFrom = formString(formData.get('effectiveFrom'));
  const raw = formString(formData.get('percent')).trim().replace(',', '.');
  if (mode !== 'personal' && mode !== 'service') return { error: 'Выберите способ расчёта.', saved: '' };
  if (mode === 'personal' && (!/^\d{1,3}(\.\d{1,2})?$/.test(raw) || Number(raw) > 100)) {
    return { error: 'Укажите процент от 0 до 100, не больше двух знаков после запятой.', saved: '' };
  }
  try {
    await apiSend(`/payroll/config/${encodeURIComponent(id)}/master-rates`, 'PUT', {
      effectiveFrom, percent: mode === 'service' ? null : Number(raw),
    });
  } catch (e) {
    unstable_rethrow(e);
    return { error: e instanceof ApiError ? e.message : 'Ответ не пришёл. Обновите карточку и проверьте ставку.', saved: '' };
  }
  revalidatePath(`/staff/${id}`);
  const terms = mode === 'service' ? 'по условиям услуги' : `${Number(raw).toLocaleString('ru-RU')}%`;
  return { error: '', saved: `Сохранено с ${formatDate(effectiveFrom)}: ${terms}.` };
}

/** Use the Monday and shift count from the preview; the API owns the week boundaries. */
export async function closeWeek(id: string, week: string, shifts: number | null): Promise<void> {
  try {
    await apiSend('/payroll/payouts/close-week', 'POST', {
      userId: id,
      week,
      ...(shifts === null ? {} : { shiftsCount: shifts }),
    });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'PAYROLL_REVIEW_REQUIRED') blockedPeriod(id, week, shifts, e);
    if (e instanceof ApiError) back(id, e.message, week);
    throw e;
  }
  revalidatePath(`/staff/${id}`);
  back(id, undefined, week);
}
