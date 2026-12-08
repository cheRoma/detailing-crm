import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { installedModules } from '@/lib/installed-modules';
import { BookingPage, bookingViewport } from './booking-page';

export const metadata: Metadata = {
  title: 'Запись в студию',
  description: 'Выбор услуги и времени визита в детейлинг-студию.',
  // The CRM's root layout says noindex; this page is the studio's public door, so it opts back in.
  robots: { index: true, follow: true },
};

export const viewport = bookingViewport;

// Prices and the service list change in the CRM at any moment — never serve a cached catalog.
export const dynamic = 'force-dynamic';

export default async function ZapisPage() {
  if (!(await installedModules()).onlineBooking) notFound();
  return <BookingPage />;
}
