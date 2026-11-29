import { ConflictException } from '@nestjs/common';

import { Auditable, AuditRecord } from '@/core/audit/audit-events';

/**
 * Thrown when a user with this email already exists. Creating users goes
 * only through registration for now, so it is described as a failed
 * registration; revisit the event name when another caller appears.
 */
export class EmailTakenException
  extends ConflictException
  implements Auditable
{
  constructor(private readonly email: string) {
    super('User with this email already exists');
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'registration.failed',
      data: { email: this.email, reason: 'email_taken' },
    };
  }
}
