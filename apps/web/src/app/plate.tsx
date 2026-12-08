import Link from 'next/link';
import { splitPlate } from '@/lib/plate';

/**
 * The plate, drawn as a plate.
 *
 * A detailing shop does not identify a car by «Mercedes-Benz E200». It identifies it by the number on
 * the back of it — that is what is shouted across the floor, written on the key tag, and searched for.
 * It used to render as the tail of a grey sentence («Mercedes-Benz E200 · P345CT777»), in the faintest
 * colour on the screen, wrapping onto a second line and leaving the «·» dangling. The one string the
 * admin actually scans for was the hardest thing on the row to find.
 *
 * `href` makes it the way into that car's history. Without it, it is just the identifier.
 *
 * No onClick, and that is deliberate: the row's own link is STRETCHED under it with a pseudo-element
 * rather than wrapping it, so this anchor already sits above and wins the click on its own. Which
 * means this stays a server component.
 */
export function Plate({
  plate,
  href,
  size,
}: {
  plate: string;
  href?: string;
  /**
   * `lg` where the car IS the subject (the order card, the car's own history); `sm` inside a calendar
   * card, which is 12px tall text in a box the length of the booking — a full-size plate there would
   * be the loudest thing on the grid, and the grid is about TIME.
   */
  size?: 'lg' | 'sm';
}) {
  const { main, region } = splitPlate(plate);
  const cls = `plate${size ? ` ${size}` : ''}`;
  const body = (
    <>
      <span className="plate-n">{main}</span>
      {region && <span className="plate-r">{region}</span>}
    </>
  );

  if (!href) return <span className={cls}>{body}</span>;
  return (
    <Link href={href} className={`${cls} plate-live`} title={`Все заказы по номеру ${plate}`}>
      {body}
    </Link>
  );
}
