import { HttpStatus } from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';
import { ApiException } from '@/core/errors/api-exception';
import { ErrorCode } from '@/core/errors/error-code';

import { INVALID_CONFIRMATION } from './registration.exceptions';

/**
 * Exceptions of the login confirmation. They only carry context; the global
 * AuditExceptionFilter turns it into an audit record. Nothing here may hold
 * a password, a code or a token.
 */

/**
 * Unknown, used, replaced or expired code or link, an unknown attempt, or a
 * user who may no longer sign in. One answer for all of them.
 */
export class InvalidLoginConfirmationException
  extends ApiException
  implements Auditable
{
  constructor(
    private readonly method: 'otp' | 'magic_link',
    private readonly attemptId?: string,
  ) {
    super(
      ErrorCode.InvalidConfirmation,
      HttpStatus.BAD_REQUEST,
      INVALID_CONFIRMATION,
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.confirmation_failed',
      data: {
        method: this.method,
        reason: 'invalid_or_expired',
        attemptId: this.attemptId,
      },
    };
  }
}

export class LoginAttemptsExhaustedException
  extends ApiException
  implements Auditable
{
  constructor(private readonly attemptId: string) {
    super(
      ErrorCode.AttemptsExhausted,
      HttpStatus.TOO_MANY_REQUESTS,
      'Too many wrong codes, log in again to get a new one',
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.confirmation_failed',
      data: {
        method: 'otp',
        reason: 'attempts_exhausted',
        attemptId: this.attemptId,
      },
    };
  }
}

/** The password was right, but the last email was sent less than 60 s ago. */
export class LoginCooldownException extends ApiException implements Auditable {
  constructor(
    private readonly userId: string,
    retryAfterSeconds: number,
  ) {
    super(
      ErrorCode.LoginCooldown,
      HttpStatus.TOO_MANY_REQUESTS,
      `A confirmation email was sent just now, try again in ${retryAfterSeconds} seconds`,
      { details: { retryAfterSeconds } },
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.challenge_rejected',
      data: { userId: this.userId, reason: 'cooldown' },
    };
  }
}

export class LoginResendTooEarlyException
  extends ApiException
  implements Auditable
{
  constructor(
    private readonly attemptId: string,
    retryAfterSeconds: number,
  ) {
    super(
      ErrorCode.ResendCooldown,
      HttpStatus.TOO_MANY_REQUESTS,
      `Resend is available in ${retryAfterSeconds} seconds`,
      { details: { retryAfterSeconds } },
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.resend_rejected',
      data: { attemptId: this.attemptId, reason: 'cooldown' },
    };
  }
}

/** Unknown or closed attempt, or a user who may no longer sign in. */
export class LoginResendUnknownException
  extends ApiException
  implements Auditable
{
  constructor(private readonly attemptId: string) {
    super(
      ErrorCode.InvalidConfirmation,
      HttpStatus.BAD_REQUEST,
      INVALID_CONFIRMATION,
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.resend_rejected',
      data: { attemptId: this.attemptId, reason: 'unknown_or_closed' },
    };
  }
}

/** The attempt is saved, but the email did not go out: use resend. */
export class LoginEmailNotSentException extends ApiException {
  constructor() {
    super(
      ErrorCode.EmailSendFailed,
      HttpStatus.SERVICE_UNAVAILABLE,
      'Confirmation email could not be sent, try resend later',
    );
  }
}
