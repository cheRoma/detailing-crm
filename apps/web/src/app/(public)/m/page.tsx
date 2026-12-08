import { BookingPage, bookingViewport } from '../../(zapis)/zapis/booking-page';
import { MiniApp } from './mini-app';

export const dynamic = 'force-dynamic';
export const viewport = bookingViewport;
export const metadata = { title: 'Запись в студию' };

export default function MiniAppPage() {
  return <BookingPage App={MiniApp} />;
}
