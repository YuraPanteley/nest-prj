import { HttpException, HttpStatus } from '@nestjs/common';

import type { BusinessError } from './business-error';
import type { ErrorCode } from './error-code';

export interface ApiExceptionOptions {
  /** The request field the error is about. */
  field?: string;
  /** Safe extra facts for the client, e.g. `{ retryAfterSeconds: 42 }`. */
  details?: Record<string, unknown>;
}

/**
 * The base of every error the API throws on purpose. It has the HTTP status,
 * the business code (`error.code`), a text for people (`message`) and, when
 * it helps, the field and the details.
 *
 * `message` is a plain text and must be safe to show: the client gets it.
 * What stays private (the real reason, ids) goes to the audit record, see
 * `Auditable`.
 */
export class ApiException extends HttpException implements BusinessError {
  readonly errorCode: ErrorCode;
  readonly errorField?: string;
  readonly errorDetails?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    status: HttpStatus,
    message: string,
    options: ApiExceptionOptions = {},
  ) {
    super(message, status);
    this.errorCode = code;
    this.errorField = options.field;
    this.errorDetails = options.details;
  }
}
