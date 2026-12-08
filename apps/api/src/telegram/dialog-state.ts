/**
 * The shape of the booking dialog. Kept apart from the service so the pieces that can silently rot —
 * the 64-byte `callback_data` budget, the step list — are unit-testable on their own.
 */

export type Step =
  | 'CONTACT'
  | 'SERVICE'
  | 'VEHICLE'
  | 'VEHICLE_TEXT'
  | 'DAY'
  | 'SLOT'
  | 'COMMENT'
  | 'CONFIRM';

export interface DialogState {
  step: Step;
  orgId: string;
  /** The org's zone. Every label the client reads is drawn on it, never on the server's clock. */
  timeZone: string;
  touchedAt: number;
  /** Set once the chat is bound to a Client; a guest keeps name/phone from the shared contact instead. */
  clientId?: string;
  guestName?: string;
  guestPhone?: string;
  serviceId?: string;
  serviceName?: string;
  durationMin?: number;
  /** The service's post type — the free-slot grid counts capacity per type. */
  postKind?: 'WASH' | 'DETAILING';
  vehicleId?: string;
  vehicleText?: string;
  day?: string;
  startsAt?: Date;
  comment?: string;
  /**
   * What the last keyboard actually offered. Telegram does not sign `callback_data`, so a day or a
   * time coming back is only trustworthy if it is one we put on a button — otherwise the 14-day
   * horizon (and the free-slot grid behind it) is merely a suggestion the client can edit.
   */
  offeredDays?: string[];
  /** Offered start instants, as ISO strings — compared by value, not by Date identity. */
  offeredSlots?: string[];
}

/** One inline button. `data` is what comes back on a tap. */
export interface Button {
  text: string;
  data: string;
}

/** What the dialog wants said. The service renders it into grammY; the dialog never touches the net. */
export interface Reply {
  text: string;
  buttons?: Button[][];
  /** Show the reply-keyboard «share contact» button instead of inline buttons. */
  requestContact?: boolean;
}

export type ActionKind =
  | 'page' // another page of the flat service list (payload: page number)
  | 'svc' // service chosen
  | 'veh' // vehicle chosen ('new' → type it in)
  | 'day' // day chosen (YYYY-MM-DD)
  | 'slot' // start time chosen (ISO)
  | 'skip' // skip the comment
  | 'send' // file the request
  | 'cancel'; // drop the dialog

const KINDS: ActionKind[] = ['page', 'svc', 'veh', 'day', 'slot', 'skip', 'send', 'cancel'];

/** `kind:value` — short on purpose: a cuid is 25 chars, so the whole payload stays well under 64 bytes. */
export function encodeAction(kind: ActionKind, value = ''): string {
  return value ? `${kind}:${value}` : kind;
}

/** Returns null for anything we did not mint — a stale keyboard from a previous release, say. */
export function decodeAction(data: string): { kind: ActionKind; value: string } | null {
  const [kind, ...rest] = data.split(':');
  if (!KINDS.includes(kind as ActionKind)) return null;
  return { kind: kind as ActionKind, value: rest.join(':') };
}
