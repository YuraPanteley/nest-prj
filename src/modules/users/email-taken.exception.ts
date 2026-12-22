import { HttpStatus } from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';
import { ApiException } from '@/core/errors/api-exception';
import { ErrorCode } from '@/core/errors/error-code';

/**
 * Thrown when a user with this email already exists. Creating users goes
 * only through registration for now, so it is described as a failed
 * registration; revisit the event name when another caller appears.
 */
export class EmailTakenException extends ApiException implements Auditable {
  constructor(private readonly email: string) {
    super(
      ErrorCode.UserAlreadyExists,
      HttpStatus.CONFLICT,
      'User with this email already exists',
      { field: 'email' },
    );
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'registration.failed',
      data: { email: this.email, reason: 'email_taken' },
    };
  }
}
