/**
 * The one translation from what the dialog wants said (`Reply`) into what Telegram is sent
 * (`reply_markup`). Pure and separate from the service so the mapping is unit-testable without a bot:
 * the handlers around it are a thin shell we cannot exercise offline, but this — the part that decides
 * whether a client sees buttons, a «share contact» key, or a cleared keyboard — is exactly the part
 * that would rot silently.
 */
import { Reply } from './dialog-state';

/** A `keyboard` (not `inline_keyboard`): only a reply-keyboard button can hand us a phone number. */
export interface ContactKeyboard {
  keyboard: { text: string; request_contact: true }[][];
  resize_keyboard: true;
  one_time_keyboard: true;
}

export interface InlineKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

/** Telegram keeps a reply-keyboard up until it is explicitly taken down. */
export interface KeyboardRemoval {
  remove_keyboard: true;
}

export type Markup = ContactKeyboard | InlineKeyboard | KeyboardRemoval;

/**
 * `requestContact` wins over `buttons` — a Reply never carries both, and the contact key is the only
 * one that can answer the question it comes with.
 *
 * A reply with neither takes the keyboard DOWN rather than leaving it alone: the «Поделиться контактом»
 * key is the one keyboard we ever raise, and a plain message means the dialog has moved past it (or
 * ended). `remove_keyboard` on a chat with no keyboard up is a no-op, so it is safe to send always —
 * and far safer than leaving a live «share your phone» button under a finished conversation.
 */
export function replyMarkup(reply: Reply): Markup {
  if (reply.requestContact) {
    return {
      keyboard: [[{ text: 'Поделиться контактом', request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    };
  }
  if (reply.buttons?.length) {
    return {
      inline_keyboard: reply.buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
    };
  }
  return { remove_keyboard: true };
}
