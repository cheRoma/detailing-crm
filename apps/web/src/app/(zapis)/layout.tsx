/**
 * The public online booking page's own route group: no `AppShell`, no session, and — unlike `(public)` — no Telegram
 * script. A visitor from Yandex Maps should not download telegram.org's SDK to book a car wash.
 */
export default function ZapisLayout({ children }: { children: React.ReactNode }) {
  return children;
}
