import type { CalendarBooking } from '@/lib/booking-types';
import { issueGatePassAction, revokeGatePassAction } from './actions';

type Props = {
  booking: CalendarBooking;
  pending: boolean;
  run: (work: () => Promise<{ error: string } | void>) => void;
};

export function BookingPass({ booking, pending, run }: Props) {
  const pass = booking.gatePass;
  if (pass === undefined || !booking.vehicle?.plate) return null;
  const time = (date: string) => new Date(date).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="row" style={{ alignItems: 'center' }}>
      {pass?.status === 'ARRIVED' ? (
        <span className="pill signed">✅ Клиент проехал{pass.arrivedAt && ` в ${time(pass.arrivedAt)}`}</span>
      ) : pass?.status === 'ISSUED' ? (
        <>
          <span className="faint">Пропуск выдан до {time(pass.scheduleEndAt)}</span>
          <button className="btn small" type="button" disabled={pending} onClick={() => run(() => revokeGatePassAction(booking.id))}>
            {pending ? 'Отзываем…' : 'Отозвать пропуск'}
          </button>
        </>
      ) : (
        <button className="btn small" type="button" disabled={pending} onClick={() => run(() => issueGatePassAction(booking.id))}>
          {pending ? 'Заказываем…' : 'Заказать пропуск'}
        </button>
      )}
    </div>
  );
}
