import { passForCalendar, smartgateInstalled } from './smartgate/installation';

export function installedModules() {
  const flag = process.env.TELEGRAM_ENABLED;
  const telegram = flag === undefined ? Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()) : flag === 'true';
  // Existing deployments offered public bookings before this switch existed.
  const bookingFlag = process.env.ONLINE_BOOKING_ENABLED;
  const onlineBooking = bookingFlag === undefined || bookingFlag === 'true';
  const bundlesFlag = process.env.BUNDLES_ENABLED;
  const bundles = bundlesFlag === undefined || bundlesFlag === 'true';
  const stockFlag = process.env.STOCK_ENABLED;
  const stock = stockFlag === undefined || stockFlag === 'true';
  return { stock, smartgate: smartgateInstalled(), telegram, onlineBooking, bundles };
}

export function calendarModuleFields() {
  return installedModules().smartgate ? passForCalendar : {};
}
