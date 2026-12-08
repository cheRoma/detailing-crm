import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listStaff, sortStaff } from '@/lib/staff';
import { readViewer } from '@/lib/session';
import { StaffList } from './staff-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Сотрудники' };

/**
 * Hiring, at last, without a developer.
 *
 * Until this screen existed a studio could not take on a master at all: there is no «Сотрудники» page,
 * `POST /users` is OWNER-only, and the demo owner's password was printed once by the seed and lost. The
 * stopgap was `prisma/add-user.ts` — a script, on a server, run by me. That is not a product.
 *
 * OWNER-only, matching `/users` on the API. An admin who types the URL lands back on the orders list,
 * exactly as he does with the dashboard — a wall, not an error message.
 */
export default async function StaffPage() {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER') redirect('/today');

  const staff = sortStaff(await listStaff());

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <h1>Сотрудники</h1>
        <div className="faint">
          Кто работает в студии и что каждый видит. Уволенного — отключите: он перестанет входить, а его
          заказы и зарплата останутся в истории.
        </div>
        <p><Link className="btn" href="/staff/payroll">Зарплатная ведомость</Link></p>
      </header>

      {/* The viewer's own id, so the screen can refuse to offer him the one switch he must never flip:
          himself. The API refuses it too — this only spares him the click. */}
      <StaffList staff={staff} viewerId={viewer.userId} />
    </main>
  );
}
