'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
import type { Brand } from '@/lib/brand';
import type { ViewerRole } from '@/lib/session';
// `calendar` moved into the `(app)` route group; the group folder is invisible in the URL but is a
// real directory on disk, so the import path must include it.
import { SidebarMiniMonth, TodayMiniMonth } from './(app)/calendar/sidebar-mini-month';
import { logout } from './auth-actions';

/**
 * The shell: a rail on the left, the workspace beside it, and the right edge kept free for the drawer.
 *
 * This replaced a horizontal nav, and the reason is structural rather than decorative. A top bar
 * spends the scarce axis (vertical) on chrome, cannot hold eight destinations without wrapping — it
 * already wrapped raggedly on a phone, which is why `.appnav-links` carried a media query apologising
 * for it — and, decisively, it leaves nowhere for a detail panel to live. Every operational tool in
 * the reference set (Attio, Linear, GlossGenius) converges on the rail for the same reason: the list
 * needs the right edge.
 *
 * The rail is grouped, not listed. «Заказы» and «Склад» are different KINDS of destination — one is
 * the work in front of you, the other is the studio behind it — and eight flat links is a wall.
 */

interface Item {
  href: string;
  label: string;
  ownerOnly?: boolean;
  adminUp?: boolean;
}

const GROUPS: Array<{ title: string | null; items: Item[] }> = [
  {
    title: 'Работа',
    items: [
      // First, and it is the point of this redesign: opening the CRM should answer «что делать
      // сейчас», not «вот таблица».
      { href: '/today', label: 'Сегодня' },
      { href: '/orders', label: 'Заказы' },
      { href: '/calendar', label: 'Календарь' },
      // `/clients` is OWNER/ADMIN on the API — a master has no business in the client base, and
      // showing him the link would be a promise the API breaks on click. (This is the exact bug that
      // took the master's order list down in production: the page fetched what his role could not
      // read, and 403 inside a Server Component is not a hidden button, it is a dead page.)
      { href: '/clients', label: 'Клиенты', adminUp: true },
      // БЕЗ ролевого гейта, и это единственный денежный пункт без него. `/me/payroll` берёт userId из
      // токена, поэтому каждый видит СЕБЯ: владельцу и администратору он тоже честен. Для мастера это
      // вообще первое место, где он может увидеть свою зарплату, не спрашивая владельца.
      { href: '/me', label: 'Мои деньги' },
    ],
  },
  {
    title: 'Студия',
    items: [
      // The price list — what the studio sells and for how much. OWNER/ADMIN, matching `/services`.
      { href: '/services', label: 'Услуги', adminUp: true },
      // Same gate as «Услуги» — a bundle is a catalogue object, not a sale in progress.
      { href: '/bundles', label: 'Комплексы', adminUp: true },
      // Same gate as «Услуги» — the capacity pool the calendar counts against is studio configuration,
      // not a master's business.
      { href: '/posts', label: 'Посты', adminUp: true },
      // Склад видит и мастер: в режиме полки он отмечает «кончается». В режиме учёта страница сама
      // уводит его на /today — режим знает API, а не меню.
      { href: '/stock', label: 'Склад' },
      // Рядом со складом, и с тем же гейтом: долг поставщику растёт от прихода на склад, и вводит приход
      // тот же человек, что потом платит по накладной. `/suppliers` на API — OWNER/ADMIN.
      { href: '/suppliers', label: 'Поставщики', adminUp: true },
      // `/invoices` is OWNER/ADMIN on the API (`@Roles('OWNER', 'ADMIN')` on InvoicesController) — the
      // same gate as «Услуги»/«Склад» above, not the tighter one below. Money passing between the studio
      // and a company account is administrative work, same as the price list; it is not the owner's
      // alone the way hiring or the KPI dashboard is.
      { href: '/invoices', label: 'Счета', adminUp: true },
      { href: '/staff', label: 'Сотрудники', ownerOnly: true },
      // `/settings` is OWNER-only on the API (`@Roles('OWNER')`, class-level on `SettingsController`) —
      // unlike `/invoices` above, an admin has no admin-safe slice of it the way `/settings/vehicle-factors`
      // is for the norms screen, so the link itself is hidden from him rather than opened onto a redirect.
      { href: '/settings', label: 'Настройки', ownerOnly: true },
      { href: '/dashboard', label: 'Дашборд', ownerOnly: true },
    ],
  },
  { title: null, items: [{ href: '/help', label: 'Помощь' }] },
];

const ROLE_LABELS: Record<ViewerRole, string> = {
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
  MASTER: 'Мастер',
};

export function AppShell({
  role,
  brand,
  requests,
  bundles,
  stock,
  children,
}: {
  role: ViewerRole | null;
  brand: Brand;
  /** Booking requests still waiting for a human. Admin-only; 0 (or absent) draws no badge. */
  requests: number;
  bundles: boolean;
  stock: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const track = useRef<HTMLDivElement>(null);

  // On a phone the rail is a strip that scrolls, and «you are here» can start well past its right
  // edge — «Сотрудники» opens at 550px on a 390px screen, «Дашборд» at 664px. The bar would then show
  // no active item at all, and the screen would look like it belonged to nobody. So bring it into
  // view. Nothing to do on a desktop, where the strip does not scroll: `scrollIntoView` on an element
  // that is already visible is a no-op, and `block:'nearest'` keeps the PAGE from scrolling with it.
  useEffect(() => {
    track.current?.querySelector('.appnav-link.active')?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
    });
  }, [pathname]);

  // No session ⇒ no shell, and never on the login screen even if a stale `crm_at` cookie still decodes
  // to a role (middleware does not run for /login, so the viewer cannot be trusted there). The page
  // renders bare, exactly as it did before there was a shell.
  if (!role || pathname === '/login') return <>{children}</>;

  const groups = GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => {
      if (!stock && (i.href === '/stock' || i.href === '/suppliers')) return false;
      if (i.href === '/bundles' && !bundles) return false;
      if (i.ownerOnly) return role === 'OWNER';
      if (i.adminUp) return role === 'OWNER' || role === 'ADMIN';
      return true;
    }),
  })).filter((g) => g.items.length > 0);

  const home = groups[0]?.items[0]?.href ?? '/orders';

  return (
    <div className="shell">
      <aside className="appside">
        {/* The studio's NAME, not its lockup: at rail height the lockup collapses into texture, and its
            dark plate fights the ink pill of the active item — two black blocks, and the one that means
            «you are here» loses. The picture gets the login screen, where it has room to be itself. */}
        <Link href={home} className="brandmark">
          <span className="brandword">{brand.name}</span>
        </Link>

        {/* The month navigator: sidebar, under the brand mark — not a column of its own beside the
            day grid. НА КАЖДОМ ЭКРАНЕ, а не только в календаре: вопрос «какое сегодня число и что на
            неделе» стоит и на складе, и в заказах, а ходить за ответом на отдельную страницу — это два
            перехода ради взгляда. Стрелки виджета листают месяц на месте, поэтому со страницы он не
            уводит (см. `MiniMonth`).

            ДВА КОМПОНЕНТА, А НЕ ОДИН С ФЛАГОМ, и причина не в стиле. `useSearchParams()` требует
            границы `Suspense`, а граница В КОРНЕВОМ ШЕЛЛЕ пересуспендивается на каждой навигации,
            меняющей query, — то есть на КАЖДОЙ странице приложения. Ловилось это как зависшая ссылка
            пагинации: клик проходил, адрес не менялся секундами. Строка запроса нужна только
            календарю, поэтому только он платит эту цену.

            Вне `.side-track` виджет остаётся намеренно: иначе на телефоне месяц стал бы частью
            горизонтальной полосы навигации. */}
        <div className="side-minimonth">
          {pathname === '/calendar' ? (
            <Suspense fallback={null}>
              <SidebarMiniMonth />
            </Suspense>
          ) : (
            <TodayMiniMonth />
          )}
        </div>

        {/* On a phone the rail lies down and becomes a scrolling strip, and this wrapper is what
            scrolls. It is `display:contents` on a desktop — the rail is laid out exactly as if it
            were not here — because the strip needs ONE scroll container around every destination,
            and the groups are separate <nav>s. Without it the media query could only turn the rail
            sideways, which is what it did: the groups stayed vertical blocks inside a horizontal
            bar, so the links stacked into ragged columns 132px tall and «Помощь» and «Выход» sat
            off-screen with no way to reach them. */}
        <div className="side-track" ref={track}>
          {groups.map((g, gi) => (
            <nav key={g.title ?? `g${gi}`} aria-label={g.title ?? 'Дополнительно'}>
              {g.title && <div className="side-s">{g.title}</div>}
              {g.items.map((i) => {
                const active = pathname === i.href || pathname.startsWith(`${i.href}/`);
                // The badge rides the calendar because that is where the requests panel actually is —
                // a count that points nowhere is decoration.
                const badge = i.href === '/calendar' && requests > 0 ? requests : null;
                return (
                  <Link
                    key={i.href}
                    href={i.href}
                    className={`appnav-link${active ? ' active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    {i.label}
                    {badge !== null && (
                      <span className="side-n" aria-label={`${badge} новых заявок`}>
                        {badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          ))}

          <div className="side-foot">
            <div className="side-who">
              <b>{brand.name}</b>
              <span>{ROLE_LABELS[role]}</span>
            </div>
            <form action={logout}>
              <button type="submit" className="btn small">
                Выход
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="shellmain">{children}</div>
    </div>
  );
}
