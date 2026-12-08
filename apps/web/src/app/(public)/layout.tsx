import Script from 'next/script';
import { notFound, redirect } from 'next/navigation';
import { installedModules } from '@/lib/installed-modules';

/**
 * The public route group: the Telegram Mini App at `/m`, with no `AppShell`, no session, no rail.
 *
 * `next/script` instead of a raw `<script>` tag — `@next/next/no-sync-scripts` flags the tag outright,
 * and `next/script` also dedupes the load if a future page under this group needs it again.
 * `afterInteractive` (not `beforeInteractive`): that strategy is reserved for the ROOT layout in the
 * App Router, and this is a nested layout under `(public)` — the root layout stays the minimal
 * html/body/font shell shared with the CRM.
 */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const modules = await installedModules();
  if (!modules.onlineBooking) notFound();
  if (!modules.telegram) redirect('/zapis');
  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      {children}
    </>
  );
}
