import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ActErrorCode } from '../acts/act-error-codes';
import { OrderErrorCode } from '../orders/order-error-codes';
import { BookingErrorCode } from '../bookings/booking-error-codes';
import { PostErrorCode } from '../posts/post-error-codes';
import { InvoiceErrorCode } from '../invoices/invoice-error-codes';
import { MaterialErrorCode } from '../materials/material-error-codes';
import { PhotoErrorCode } from '../photos/photo-error-codes';
import { PayrollErrorCode } from '../payroll/payroll-error-codes';
import { AbsenceErrorCode } from '../absences/absence-error-codes';
import { AuthErrorCode } from '../auth/auth-error-codes';
import { BranchErrorCode } from '../branches/branch-error-codes';
import { BundleErrorCode } from '../bundles/bundle-error-codes';
import { ClientErrorCode } from '../clients/client-error-codes';
import { CommonErrorCode } from '../common/common-error-codes';
import { ReportErrorCode } from '../reports/report-error-codes';
import { ServiceErrorCode } from '../services/service-error-codes';
import { SmartgateErrorCode } from '../smartgate/smartgate-error-codes';
import { SupplierErrorCode } from '../suppliers/supplier-error-codes';
import { UserErrorCode } from '../users/user-error-codes';
import { VehicleErrorCode } from '../vehicles/vehicle-error-codes';

/**
 * Every machine code any module is allowed to throw, unioned in one place. A module lands its own
 * `as const` code object (see `acts/act-error-codes.ts`, `orders/order-error-codes.ts`) and its union
 * joins this alias. `badRequestWithCode` and friends below type their `code` parameter as `ErrorCode`,
 * not `string`, so `badRequestWithCode('x', 'ACTS_TYPO')` fails to compile: the string literal
 * `'ACTS_TYPO'` is not a member of the union unless it is actually one of the codes a module declared.
 * A generic `<C extends string>` would NOT catch this — it would infer `C` from whatever literal was
 * passed and accept it, typo included, which is exactly the hole this type closes.
 */
export type ErrorCode =
  | ActErrorCode
  | OrderErrorCode
  | BookingErrorCode
  | PostErrorCode
  | InvoiceErrorCode
  | MaterialErrorCode
  | PhotoErrorCode
  | PayrollErrorCode
  | AbsenceErrorCode
  | AuthErrorCode
  | BranchErrorCode
  | BundleErrorCode
  | ClientErrorCode
  | CommonErrorCode
  | ReportErrorCode
  | ServiceErrorCode
  | SmartgateErrorCode
  | SupplierErrorCode
  | UserErrorCode
  | VehicleErrorCode;

/**
 * A machine code alongside the English `message`. `message` stays what it always was — the string an
 * e2e test matches and an old client still reads — `code` is new and additive. The web reads `code`
 * first and falls back to translating `message` by text, so nothing that already works stops working.
 */
function codedBody(status: HttpStatus, message: string, code: ErrorCode, extra?: Record<string, unknown>) {
  // `extra` is additive too — machine-readable facts a screen must act on (which row, by id). It cannot
  // override the three standard keys: they are spread last.
  return { ...extra, statusCode: status, message, code };
}

export function badRequestWithCode(
  message: string,
  code: ErrorCode,
  extra?: Record<string, unknown>,
): BadRequestException {
  return new BadRequestException(codedBody(HttpStatus.BAD_REQUEST, message, code, extra));
}

export function conflictWithCode(
  message: string,
  code: ErrorCode,
  extra?: Record<string, unknown>,
): ConflictException {
  return new ConflictException(codedBody(HttpStatus.CONFLICT, message, code, extra));
}

export function notFoundWithCode(message: string, code: ErrorCode): NotFoundException {
  return new NotFoundException(codedBody(HttpStatus.NOT_FOUND, message, code));
}

/** Orders is the first module with coded 403s (owner-approval discount, material write-off override). */
export function forbiddenWithCode(message: string, code: ErrorCode): ForbiddenException {
  return new ForbiddenException(codedBody(HttpStatus.FORBIDDEN, message, code));
}

/** Auth is the first module with coded 401s (login, refresh, the JWT guard). Same body as the rest. */
export function unauthorizedWithCode(message: string, code: ErrorCode): UnauthorizedException {
  return new UnauthorizedException(codedBody(HttpStatus.UNAUTHORIZED, message, code));
}
