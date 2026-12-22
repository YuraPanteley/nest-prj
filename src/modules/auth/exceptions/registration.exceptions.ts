import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';
import { BusinessError } from '@/core/errors/business-error';
import { ErrorCode } from '@/core/errors/error-code';

/**
 * Exceptions of the registration flow. They only carry context; the global
 * AuditExceptionFilter turns it into an audit record. Nothing here may hold
 * a password, a code or a token.
 */

export const INVALID_CONFIRMATION = 'Invalid or expired confirmation';

export class RegistrationUnavailableException
  extends ServiceUnavailableException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.RegistrationUnavailable;

  constructor(private readonly email: string) {
    super('Registration is temporarily unavailable');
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
  extends BadRequestException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.ConfirmationInvalid;

  constructor(
    private readonly method: 'otp' | 'magic_link',
    private readonly attemptId?: string,
  ) {
    super(INVALID_CONFIRMATION);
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
  extends HttpException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.ConfirmationAttemptsExhausted;

  constructor(private readonly attemptId: string) {
    super(
      'Too many wrong codes, request a new one',
      HttpStatus.TOO_MANY_REQUESTS,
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
export class ResendUnknownException
  extends BadRequestException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.ResendUnknown;

  constructor(private readonly email: string) {
    super(INVALID_CONFIRMATION);
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'resend.rejected',
      data: { email: this.email, reason: 'unknown_or_not_pending' },
    };
  }
}

export class ResendTooEarlyException
  extends HttpException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.ResendTooEarly;

  readonly errorDetails: { cooldownSeconds: number };

  constructor(
    private readonly email: string,
    cooldownSeconds: number,
  ) {
    super(
      `Resend is available once per ${cooldownSeconds} seconds`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
    this.errorDetails = { cooldownSeconds };
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'resend.rejected',
      data: { email: this.email, reason: 'cooldown' },
    };
  }
}

/** The account is saved, but the email did not go out: use resend. */
export class ConfirmationEmailNotSentException
  extends ServiceUnavailableException
  implements BusinessError
{
  readonly errorCode = ErrorCode.ConfirmationEmailNotSent;

  constructor() {
    super('Confirmation email could not be sent, try resend later');
  }
}
