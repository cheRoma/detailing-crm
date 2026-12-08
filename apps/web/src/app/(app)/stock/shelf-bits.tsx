import { SHELF_STATE_LABEL, shelfPhotoUrl, type ShelfItem, type ShelfState } from '@/lib/shelf';

/**
 * The small pieces both shelf screens draw — the thumbnail, the state badge, how a shelf is named. Kept
 * apart from `shelf-view.tsx` so «Купить» does not carry the item sheet and form in its bundle.
 */

const PILL: Record<ShelfState, string> = { ENOUGH: 'pill sh-enough', LOW: 'pill sh-low', OUT: 'pill sh-out' };

/** A shelf is usually a number («3»), sometimes a place («шкаф у мойки»). Each reads differently. */
export const isNumbered = (shelf: string) => /^\d+$/.test(shelf);
export const shelfHeading = (shelf: string | null) =>
  shelf === null ? 'Без полки' : isNumbered(shelf) ? `Полка ${shelf}` : shelf;
export const shelfWhere = (shelf: string) => (isNumbered(shelf) ? `на полке ${shelf}` : `в месте «${shelf}»`);

export function ShelfThumb({ item, big = false }: { item: ShelfItem; big?: boolean }) {
  if (!item.photoId) return <span className={big ? 'shelf-photo empty' : 'shelf-thumb'} aria-hidden />;
  return (
    /* eslint-disable-next-line @next/next/no-img-element -- bytes come through our own route
       (`/api/shelf-photo`); `next/image` would need `unoptimized` here anyway, as on the staff card. */
    <img
      className={big ? 'shelf-photo' : 'shelf-thumb'}
      src={shelfPhotoUrl(item.photoId)}
      alt={big ? item.name : ''}
      loading={big ? undefined : 'lazy'}
    />
  );
}

export function ShelfPill({ item }: { item: ShelfItem }) {
  if (item.orderedAt) return <span className="pill sh-ordered">Заказано</span>;
  return <span className={PILL[item.shelfState]}>{SHELF_STATE_LABEL[item.shelfState]}</span>;
}
