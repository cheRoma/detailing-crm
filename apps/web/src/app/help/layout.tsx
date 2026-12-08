import type { Metadata } from 'next';
import Link from 'next/link';
import { brand } from '@/lib/brand';
import { publicLinks } from '@/lib/public-urls';
import { HelpNav } from './nav';
import { installedModules } from '@/lib/installed-modules';

/**
 * The manual.
 *
 * It is deliberately OUTSIDE the login wall (see the `help` exclusion in `middleware.ts`). A manual
 * that demands a password is a manual nobody opens: the master who forgot how to hand a car over is
 * standing next to that car, on his phone, and if the first thing he meets is a login form he calls
 * the admin instead — which is the exact phone call this section exists to prevent.
 *
 * Nothing in here is tenant data. It quotes the interface, not the clients: no names, no plates, no
 * money. The one example car is invented. So there is nothing behind this door worth locking.
 */
export const metadata: Metadata = {
  title: 'Инструкция — CRM детейлинга',
  description: 'Как пользоваться системой: мастеру, администратору и владельцу. С примерами.',
};

export const dynamic = 'force-dynamic';

export default async function HelpLayout({ children }: { children: React.ReactNode }) {
  const { name } = brand();

  return (
    <main className="wrap help">
      <header style={{ marginBottom: '1.2rem' }}>
        <div className="faint" style={{ marginBottom: '.2rem' }}>{name} · инструкция</div>
        <HelpNav {...await installedModules()} />
      </header>

      {children}

      <footer className="madeby">
        <span>
          Не нашли ответ? Спросите администратора студии — или посмотрите{' '}
          <Link href="/help/problems">«Если что-то пошло не так»</Link>.
        </span>
        {/* Canonical studio signature. Markup copied from the skill's source of truth; only __HOST__
            is substituted, so referral traffic from this stand is attributable like every other site. */}
        <a
          className="ostov-sign"
          href={publicLinks().signatureUrl}
          target="_blank"
          rel="noopener"
          aria-label="Разработка — студия Ostov"
        >
          Разработка — Ost<span className="ostov-sign__o">o</span>v
          <svg className="ostov-sign__arr" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
            <path
              d="M5 11 11 5M11 5H5.6M11 5v5.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </a>
      </footer>
    </main>
  );
}
