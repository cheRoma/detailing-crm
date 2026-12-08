/**
 * Every machine code the users module can throw (`UsersService`, `SkillsService`). `NOT_FOUND` covers the employee lookup in all three places.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const USER_CODES = {
  NOT_FOUND: 'USERS_NOT_FOUND',
  SERVICE_NOT_FOUND: 'USERS_SERVICE_NOT_FOUND',
  CANNOT_DEACTIVATE_SELF: 'USERS_CANNOT_DEACTIVATE_SELF',
  LAST_OWNER: 'USERS_LAST_OWNER',
} as const;

export type UserErrorCode = (typeof USER_CODES)[keyof typeof USER_CODES];
