/**
 * What a car is CALLED in text: in a bot message, in a report, on an acceptance act, on an invoice.
 *
 * The model is optional (`Vehicle.model` is nullable): at the counter the make is often all anyone
 * knows — «приеду на Тойоте». A template string would print «Toyota null», and it would print it on
 * paper the client signs. So the join lives in exactly one place and everyone calls it.
 *
 * The plate is NOT part of this. Every screen draws a plate as a plate (`<Plate>`, `splitPlate`), and
 * the two callers that do want it in a sentence (the bot's `carLabel`) add it themselves.
 */
export const vehicleTitle = (v: { make: string; model: string | null }): string =>
  [v.make, v.model].map((part) => part?.trim()).filter(Boolean).join(' ');
