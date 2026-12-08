import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

const inter = localFont({
  src: './fonts/inter.woff2',
  weight: '100 900',
  display: 'swap',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: 'CRM детейлинга',
  // The admin panel is not for search engines, and the pages carry client names and plates.
  robots: { index: false, follow: false },
};

// Minimal shell shared by EVERY route: the CRM ((app) group), the public login/help pages, and
// (eventually) the Telegram Mini App. AppShell/readViewer/requests-count live in `(app)/layout.tsx`
// now — a mistake there can no longer take down a page outside that group.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
