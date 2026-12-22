import { UnauthorizedException } from '@nestjs/common';

import {
  Auditable,
  AuditEventMap,
  AuditRecord,
} from '@/core/audit/audit-events';
import { BusinessError } from '@/core/errors/business-error';
import { ErrorCode } from '@/core/errors/error-code';

/** The only thing a client ever learns about a refused login. */
export const INVALID_CREDENTIALS = 'Invalid email or password';

/**
 * Unknown email, wrong password or an account that is not `active`: the
 * response is the same 401 for all of them, so nobody can find out which
 * emails exist or in which state they are. The reason goes to the audit log
 * only, written by the global AuditExceptionFilter. Nothing here may hold a
 * password or a hash.
 */
export class InvalidCredentialsException
  extends UnauthorizedException
  implements Auditable, BusinessError
{
  readonly errorCode = ErrorCode.InvalidCredentials;

  constructor(private readonly failure: AuditEventMap['login.failed']) {
    super(INVALID_CREDENTIALS);
  }

  toAuditRecord(): AuditRecord {
    return { event: 'login.failed', data: this.failure };
  }
}
