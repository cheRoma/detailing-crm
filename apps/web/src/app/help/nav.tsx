'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { StripScroll } from '../strip-scroll';

/**
 * The table of contents, on every page of the manual.
 *
 * A client component for one reason only: `aria-current`. A person reading a manual on a phone, in a
 * garage, needs to know where they are in it — «где я и что ещё осталось» is the question a manual has
 * to answer on every screen, and a static list of links cannot answer it.
 */
export const HELP_PAGES: Array<{ href: string; label: string }> = [
  { href: '/help', label: 'Начало' },
  { href: '/help/master', label: 'Мастеру' },
  { href: '/help/admin', label: 'Администратору' },
  { href: '/help/owner', label: 'Владельцу' },
  { href: '/help/order', label: 'Заказ' },
  { href: '/help/calendar', label: 'Записи' },
  { href: '/help/act', label: 'Акт приёмки' },
  { href: '/help/money', label: 'Деньги' },
  { href: '/help/print', label: 'Печать' },
  { href: '/help/complexes', label: 'Комплексы' },
  { href: '/help/passes', label: 'Пропуска' },
  { href: '/help/telegram', label: 'Телеграм' },
  { href: '/help/problems', label: 'Если что-то не так' },
  { href: '/help/about', label: 'О программе' },
];

export function HelpNav({ smartgate, telegram, bundles }: { smartgate: boolean; telegram: boolean; bundles: boolean }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Разделы инструкции">
      <ul className="helptoc">
        {HELP_PAGES.map((p) => {
          if (p.href === '/help/passes' && !smartgate) return null;
          if (p.href === '/help/telegram' && !telegram) return null;
          if (p.href === '/help/complexes' && !bundles) return null;
          const active = pathname === p.href;
          return (
            <li key={p.href}>
              <Link href={p.href} aria-current={active ? 'page' : undefined}>
                {p.label}
              </Link>
            </li>
          );
        })}
      </ul>
      {/* Ten entries, and on a phone they now scroll in one line instead of wrapping into four rows —
          202px, a quarter of the screen, spent on a contents list before the manual said a word. The
          price of the strip is that «Деньги» is eighth of ten and starts off-screen; this pays it. */}
      <StripScroll selector=".helptoc" active={pathname} />
    </nav>
  );
}
