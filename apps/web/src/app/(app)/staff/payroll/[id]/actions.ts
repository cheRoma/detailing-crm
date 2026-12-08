'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { ApiError, apiSend } from '@/lib/api';
import { formString } from '@/lib/form-data';
import { statementDetailHref, type ClosedPayrollAmount, type PayrollReview, type StatementRange } from '@/lib/payroll-statement';

export async function reconcile(
  id: string, range: StatementRange, returnParams: Record<string, string>,
  review: Pick<PayrollReview, 'key' | 'version'>, form: FormData,
) {
  const decision = formString(form.get('decision'));
  const keepItemId = formString(form.get('keepItemId'));
  const back = (params: Record<string, string>) => statementDetailHref(id, range, { ...returnParams, ...params });
  if (!['both', 'working', 'keep'].includes(decision) || (decision === 'keep' && !keepItemId)) {
    redirect(back({ error: 'Выберите работу, которую нужно оставить в расчёте.' }));
  }
  let result: { saved: true; closedFor: ClosedPayrollAmount[] };
  try {
    result = await apiSend('/payroll/payouts/reconcile', 'POST', {
      ...range, key: review.key, version: review.version, decision,
      ...(decision === 'keep' && { keepItemId }),
    });
  } catch (error) {
    unstable_rethrow(error);
    // A changed pair can affect other employees even though this submission did not succeed.
    revalidatePath('/staff/payroll', 'layout');
    if (error instanceof ApiError && error.code === 'PAYROLL_REVIEW_STALE') redirect(back({ review: 'stale' }));
    redirect(back({ error: error instanceof ApiError ? error.message : 'Ответ не пришёл. Проверьте, осталась ли работа в списке.' }));
  }
  revalidatePath('/staff/payroll', 'layout');
  revalidatePath('/staff/[id]', 'page');
  revalidatePath('/me');
  redirect(back({ saved: result.closedFor?.length ? 'check-payout' : 'decision' }));
}

export async function closeStatementPeriod(id: string, range: StatementRange) {
  try {
    await apiSend('/payroll/payouts/close', 'POST', { userId: id, periodStart: range.from, periodEnd: range.to });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    revalidatePath('/staff/payroll', 'layout');
    if (error.code === 'PAYROLL_REVIEW_REQUIRED') redirect(statementDetailHref(id, range, { custom: '1', review: 'required' }));
    redirect(statementDetailHref(id, range, { custom: '1', error: error.message }));
  }
  revalidatePath('/staff/payroll', 'layout');
  revalidatePath(`/staff/${encodeURIComponent(id)}`);
  redirect(statementDetailHref(id, range, { custom: '1', saved: 'payout' }));
}
