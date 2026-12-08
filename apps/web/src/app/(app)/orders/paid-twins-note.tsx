import Link from 'next/link';
import { money } from '@/lib/format';
import type { PaidTwin } from '@/lib/orders';


export function PaidTwinsNote({ twins }: { twins: PaidTwin[] }) {
  if (twins.length === 0) return null;
  return (
    <div className="banner stale" role="note" data-testid="paid-twins">
      <div>
        <strong>У этой машины уже есть оплата {twins.length === 1 ? 'в другом заказе' : 'в других заказах'}:</strong>
        <ul style={{ margin: '.35rem 0 .35rem 1.1rem', padding: 0 }}>
          {twins.map((t) => (
            <li key={t.id}>
              <Link href={`/orders/${t.id}`}>
                {dayMonth(t.day)} · {t.services.join(', ') || 'без работ'}
              </Link>
              {' '}— оплачено {money(t.paid)} из {money(t.total)}
              {t.master ? `, ${t.master}` : ''}
            </li>
          ))}
        </ul>
        Если это та же работа, второй раз оплату не принимайте — откройте тот заказ.
      </div>
    </div>
  );
}

/** Обязательная галочка в форме оплаты, когда близнецы есть. Нативный `required`: без отметки форма не уйдёт. */
export function TwinConfirm({ twins, id }: { twins: PaidTwin[]; id: string }) {
  if (twins.length === 0) return null;
  return (
    <label htmlFor={id} className="row" style={{ gap: '.4rem', alignItems: 'center', flexBasis: '100%' }}>
      <input id={id} type="checkbox" className="fixed" name="confirmTwin" required />
      <span>Это другая работа, принять оплату</span>
    </label>
  );
}

/** `2026-11-12` → `12.11`. */
function dayMonth(day: string): string {
  const [, m, d] = day.split('-');
  return `${d}.${m}`;
}
