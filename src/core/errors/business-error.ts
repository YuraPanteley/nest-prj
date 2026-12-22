import { ErrorCode } from './error-code';

/**
 * An exception that knows its own business code. The global filter puts
 * `errorCode` into `error.code`, `errorField` into `error.field` and
 * `errorDetails` into `error.details`.
 *
 * Everything here is sent to the client: only safe facts (a field name,
 * `retryAfterSeconds`), never an email, a hash or a token.
 */
export interface BusinessError {
  readonly errorCode: ErrorCode;
  /** The request field the error is about, e.g. `email`. */
  readonly errorField?: string;
  readonly errorDetails?: Record<string, unknown>;
}

export function isBusinessError(value: unknown): value is BusinessError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { errorCode?: unknown }).errorCode === 'string'
  );
}
