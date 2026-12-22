import { HttpStatus } from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';
import { ApiException } from '@/core/errors/api-exception';
import { ErrorCode } from '@/core/errors/error-code';

/**
 * Exceptions of the registration flow. They only carry context; the global
 * AuditExceptionFilter turns it into an audit record. Nothing here may hold
 * a password, a code or a token.
 */

export const INVALID_CONFIRMATION = 'Invalid or expired confirmation';

export class RegistrationUnavailableException
  extends ApiException
  implements Auditable
{
  constructor(private readonly email: string) {
    super(
      ErrorCode.RegistrationUnavailable,
      HttpStatus.SERVICE_UNAVAILABLE,
      'Registration is temporarily unavailable',
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'registration.failed',
      data: { email: this.email, reason: 'registration_unavailable' },
    };
  }
}

/** Unknown, used or expired token or code, or an unknown attempt. */
export class InvalidConfirmationException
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
      event: 'confirmation.failed',
      data: {
        method: this.method,
        reason: 'invalid_or_expired',
        attemptId: this.attemptId,
      },
    };
  }
}

export class AttemptsExhaustedException
  extends ApiException
  implements Auditable
{
  constructor(private readonly attemptId: string) {
    super(
      ErrorCode.AttemptsExhausted,
      HttpStatus.TOO_MANY_REQUESTS,
      'Too many wrong codes, request a new one',
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'confirmation.failed',
      data: {
        method: 'otp',
        reason: 'attempts_exhausted',
        attemptId: this.attemptId,
      },
    };
  }
}

/** No pending user for this email (unknown, active, blocked, ...). */
export class ResendUnknownException extends ApiException implements Auditable {
  constructor(private readonly email: string) {
    super(
      ErrorCode.InvalidConfirmation,
      HttpStatus.BAD_REQUEST,
      INVALID_CONFIRMATION,
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'resend.rejected',
      data: { email: this.email, reason: 'unknown_or_not_pending' },
    };
  }
}

export class ResendTooEarlyException extends ApiException implements Auditable {
  constructor(
    private readonly email: string,
    cooldownSeconds: number,
  ) {
    super(
      ErrorCode.ResendCooldown,
      HttpStatus.TOO_MANY_REQUESTS,
      `Resend is available once per ${cooldownSeconds} seconds`,
      { details: { cooldownSeconds } },
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'resend.rejected',
      data: { email: this.email, reason: 'cooldown' },
    };
  }
}

/** The account is saved, but the email did not go out: use resend. */
export class ConfirmationEmailNotSentException extends ApiException {
  constructor() {
    super(
      ErrorCode.EmailSendFailed,
      HttpStatus.SERVICE_UNAVAILABLE,
      'Confirmation email could not be sent, try resend later',
    );
  }
}
