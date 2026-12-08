import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { installedModules } from '@/lib/installed-modules';

export const metadata: Metadata = { title: 'Пропуска на территорию — инструкция' };

/**
 * SmartGate is a third-party gate system (`smartgate.service.ts`), and the CRM only issues a guest
 * pass into it — it does not open the barrier itself. Two honesty guards worth keeping if this page is
 * ever edited:
 *   1. the button requires the vehicle to already have a plate (`gate-pass.service.ts`: «У машины нет
 *      госномера» otherwise) — so the page must say so, not just show the happy path;
 *   2. arrival is picked up by a poll every 5 minutes (`gate-pass.cron.ts`), not instantly, so «проехал»
 *      showing up in the card is not real-time and should not read as if it were.
 */
export default async function PassesHelp() {
  if (!(await installedModules()).smartgate) notFound();
  return (
    <article>
      <h1>Пропуска на территорию</h1>
      <p className="lede">
        Гостевой пропуск для клиента — прямо из брони, без отдельного заказа через приглашение. Номер
        машины сам уходит в систему въезда на территорию, и на воротах его узнают по камере.
      </p>

      <h2>Что для этого нужно</h2>
      <p>
        У машины в брони должен быть указан <strong>госномер</strong>. Без него кнопки заказа пропуска
        просто не будет — впишите номер в карточку машины и вернитесь к брони.
      </p>

      <h2>Заказать пропуск</h2>
      <ol className="steps">
        <li>
          <b>Откройте бронь в календаре</b>
          <p>Кликните на запись клиента — справа откроется карточка.</p>
        </li>
        <li>
          <b>
            Внизу карточки — <span className="uiref">Заказать пропуск</span>
          </b>
          <p>Нажмите. Через несколько секунд кнопка сменится на «Пропуск выдан до…».</p>
        </li>
      </ol>
      <p>
        Номер клиента заносится в систему въезда <strong>на день записи</strong> — пропуск действует до
        конца этих суток, не дольше. На следующий день, даже если клиент опять приедет, нужен новый.
      </p>

      <h2>Как это работает на воротах</h2>
      <p>
        Дальше ничего нажимать не нужно. Когда машина подъезжает, камера на въезде считывает номер,
        сверяет с тем, что вы заказали, и шлагбаум открывается сам — звонить на пост охраны не нужно.
      </p>
      <p className="faint">
        Отметка о проезде проверяется каждые несколько минут, а не в ту же секунду — если клиент только
        что проехал, «✅ Клиент проехал» в карточке может появиться не сразу.
      </p>

      <h2>Клиент проехал</h2>
      <p>
        Как только система увидит проезд, надпись на карточке брони сменится на{' '}
        <span className="uiref">✅ Клиент проехал в 14:32</span>. Дальше — как обычно:{' '}
        <span className="uiref">Прибыл</span> → <span className="uiref">Создать заказ</span>.{' '}
        <Link href="/help/calendar">Про запись клиента →</Link>
      </p>

      <h2>Отозвать пропуск</h2>
      <p>
        Пока пропуск ещё не использован, рядом с ним — кнопка{' '}
        <span className="uiref">Отозвать пропуск</span>. Нажмите, если клиент отменил визит или перенёс
        его на другой день: номер уберётся из системы въезда, и старый пропуск больше не сработает.
      </p>

      <p className="faint">
        Заказывать и отзывать пропуска может администратор или владелец — как и любые другие действия с
        записями в календаре.
      </p>
    </article>
  );
}
