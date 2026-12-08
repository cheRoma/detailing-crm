import { telegramPost } from '../telegram-post';

export function POST(req: Request) {
  return telegramPost(req, 'telegram-online-bookings');
}
