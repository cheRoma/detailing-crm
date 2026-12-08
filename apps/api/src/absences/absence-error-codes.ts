/**
 * Every machine code the absences module can throw (`AbsencesService`). `USER_NOT_FOUND` is the employee the absence is for; `NOT_FOUND` is the absence itself.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const ABSENCE_CODES = {
  USER_NOT_FOUND: 'ABSENCES_USER_NOT_FOUND',
  ENDS_BEFORE_START: 'ABSENCES_ENDS_BEFORE_START',
  NOT_FOUND: 'ABSENCES_NOT_FOUND',
} as const;

export type AbsenceErrorCode = (typeof ABSENCE_CODES)[keyof typeof ABSENCE_CODES];
