import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';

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
  extends BadRequestException
  implements Auditable
{
  constructor(
    private readonly method: 'otp' | 'magic_link',
    private readonly attemptId?: string,
  ) {
    super(INVALID_CONFIRMATION);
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
  extends HttpException
  implements Auditable
{
  constructor(private readonly attemptId: string) {
    super(
      'Too many wrong codes, log in again to get a new one',
      HttpStatus.TOO_MANY_REQUESTS,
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
export class LoginCooldownException extends HttpException implements Auditable {
  constructor(
    private readonly userId: string,
    retryAfterSeconds: number,
  ) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: `A confirmation email was sent just now, try again in ${retryAfterSeconds} seconds`,
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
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
  extends HttpException
  implements Auditable
{
  constructor(
    private readonly attemptId: string,
    retryAfterSeconds: number,
  ) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: `Resend is available in ${retryAfterSeconds} seconds`,
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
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
  extends BadRequestException
  implements Auditable
{
  constructor(private readonly attemptId: string) {
    super(INVALID_CONFIRMATION);
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'login.resend_rejected',
      data: { attemptId: this.attemptId, reason: 'unknown_or_closed' },
    };
  }
}
