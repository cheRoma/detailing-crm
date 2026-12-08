import type { LowStockItem } from '../materials/low-stock';

/** Optional delivery channel for booking, order and stock events. */
export abstract class StudioNotifications {
  abstract notifyNewRequest(orgId: string, note: string): Promise<void>;
  abstract notifyBookingConfirmed(bookingId: string, contact?: { chatId: string; phone: string }): Promise<void>;
  abstract notifyOrderReady(orderId: string): Promise<void>;
  abstract notifyLowStock(orgId: string, items: LowStockItem[]): Promise<void>;
  abstract notifyShelfState(orgId: string, text: string): Promise<void>;
  abstract notifyShelfCount(orgId: string, items: Array<{ name: string; shelf: string | null; state: 'LOW' | 'OUT' }>): Promise<void>;
}
