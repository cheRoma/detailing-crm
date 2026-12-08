import { redirect } from 'next/navigation';

/**
 * Login lands here, and here now sends everyone to the work centre.
 *
 * It used to be the orders list, and that is a subtly wrong front door: a list is a place to LOOK
 * SOMETHING UP, and the first question of a working day is not «what is in the table», it is «what
 * has to happen». `/today` answers that from the same data; `/orders` is one click away for the times
 * you actually came to search.
 */
export default function Home() {
  redirect('/today');
}
