import { HttpException, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';

import { RequestValidationException } from '@/core/validation/request-validation.exception';

import { isBusinessError } from './business-error';
import { ErrorCode } from './error-code';

/** `meta` of every response, success or error. */
export interface ResponseMeta {
  requestId: string;
}

/** The body of EVERY error response of the API. */
export interface ErrorResponseBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
  meta: ResponseMeta;
}

export interface ErrorResponse {
  status: number;
  body: ErrorResponseBody;
}

const INTERNAL_MESSAGE = 'Internal server error';

/** The code for an error nobody gave a business code to, by HTTP status. */
const CODE_BY_STATUS: Record<number, ErrorCode> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.BadRequest,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.Unauthorized,
  [HttpStatus.FORBIDDEN]: ErrorCode.Forbidden,
  [HttpStatus.NOT_FOUND]: ErrorCode.NotFound,
  [HttpStatus.CONFLICT]: ErrorCode.Conflict,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RateLimited,
  [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.ServiceUnavailable,
};

function codeForStatus(status: number): ErrorCode {
  return (
    CODE_BY_STATUS[status] ??
    (status >= 500 ? ErrorCode.InternalError : ErrorCode.BadRequest)
  );
}

/**
 * Turns any exception into the status and the body of the response.
 * Pure: no logging and no reply here, so it is easy to test.
 *
 * An unknown error never shows its text: a client only learns that
 * something went wrong on the server.
 */
export function toErrorResponse(
  exception: unknown,
  requestId: string,
): ErrorResponse {
  const meta: ResponseMeta = { requestId };

  if (exception instanceof RequestValidationException) {
    return {
      status: HttpStatus.BAD_REQUEST,
      body: {
        error: {
          code: ErrorCode.ValidationFailed,
          message: 'Request validation failed',
          details: { issues: exception.issues },
        },
        meta,
      },
    };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const { message, details } = describe(exception);
    const code = isBusinessError(exception)
      ? exception.errorCode
      : exception instanceof ThrottlerException
        ? ErrorCode.RateLimited
        : codeForStatus(status);
    const businessDetails = isBusinessError(exception)
      ? exception.errorDetails
      : undefined;
    const merged = { ...details, ...businessDetails };

    return {
      status,
      body: {
        error: {
          code,
          message,
          ...(Object.keys(merged).length > 0 ? { details: merged } : {}),
        },
        meta,
      },
    };
  }

  // Errors of Fastify itself (broken JSON, too large body, ...) are not
  // HttpExceptions, but they carry a 4xx status that is the client's fault.
  const clientStatus = clientErrorStatus(exception);
  if (clientStatus !== undefined) {
    return {
      status: clientStatus,
      body: {
        error: {
          code: codeForStatus(clientStatus),
          message: (exception as Error).message,
        },
        meta,
      },
    };
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: {
      error: { code: ErrorCode.InternalError, message: INTERNAL_MESSAGE },
      meta,
    },
  };
}

/**
 * The text and the extra fields of an HttpException. Nest keeps them in
 * `getResponse()`: a string, or an object `{ statusCode, message, error, ...}`.
 * A list of messages (a validation pipe of someone else) goes to `details`.
 */
function describe(exception: HttpException): {
  message: string;
  details: Record<string, unknown>;
} {
  const response = exception.getResponse();
  if (typeof response === 'string') {
    return { message: response, details: {} };
  }

  const rest: Record<string, unknown> = { ...response };
  const message = rest.message;
  delete rest.message;
  delete rest.statusCode;
  delete rest.error;

  if (Array.isArray(message)) {
    return {
      message: 'Request failed',
      details: { ...rest, messages: message },
    };
  }
  return {
    message: typeof message === 'string' ? message : exception.message,
    details: rest,
  };
}

function clientErrorStatus(exception: unknown): number | undefined {
  if (!(exception instanceof Error)) {
    return undefined;
  }
  const status = (exception as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' && status >= 400 && status < 500
    ? status
    : undefined;
}
