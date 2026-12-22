import { ErrorCode } from './error-code';

/**
 * An exception that knows its own business code. The global filter puts
 * `errorCode` into `error.code` and `errorDetails` into `error.details`.
 *
 * `errorDetails` is sent to the client: only safe, non-secret facts
 * (for example `retryAfterSeconds`), never an email, a hash or a token.
 */
export interface BusinessError {
  readonly errorCode: ErrorCode;
  readonly errorDetails?: Record<string, unknown>;
}

export function isBusinessError(value: unknown): value is BusinessError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { errorCode?: unknown }).errorCode === 'string'
  );
}
