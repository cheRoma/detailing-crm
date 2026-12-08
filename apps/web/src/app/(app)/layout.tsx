import { getRequestsCount } from '@/lib/bookings';
import { brand } from '@/lib/brand';
import { readViewer } from '@/lib/session';
import { AppShell } from '../app-shell';
import { installedModules } from '@/lib/installed-modules';

// This layout wraps only the CRM routes ((app) group) — login/help and the future Telegram Mini App
// sit outside it and never pay for a session read or the requests-count fetch.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Role drives the rail (the dashboard is owner-only); no session (login screen) ⇒ the shell renders
  // nothing but the page.
  const viewer = await readViewer();
  const isAdmin = viewer?.role === 'OWNER' || viewer?.role === 'ADMIN';

  // The one number the rail carries. `/bookings/requests/count` exists precisely so a badge can be
  // drawn without pulling the notes — a request holds a phone number and whatever the client typed,
  // and none of that belongs in a layout that renders on every page. A studio with no bot configured
  // 400s here; that is not an error worth a page for, it is simply no badge.
  const requests = isAdmin
    ? await getRequestsCount()
        .then((r) => r.count)
        .catch(() => 0)
    : 0;

  // The env read happens HERE, on the server, and rides down as a prop: the shell is a client
  // component and this project keeps NEXT_PUBLIC_* out of the browser bundle on purpose.
  const modules = await installedModules();
  return (
    <AppShell role={viewer?.role ?? null} brand={brand()} requests={requests} bundles={isAdmin && modules.bundles} stock={modules.stock}>
      {children}
    </AppShell>
  );
}
