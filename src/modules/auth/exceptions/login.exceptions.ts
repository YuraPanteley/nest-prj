import { HttpStatus } from '@nestjs/common';

import {
  Auditable,
  AuditEventMap,
  AuditRecord,
} from '@/core/audit/audit-events';
import { ApiException } from '@/core/errors/api-exception';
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
  extends ApiException
  implements Auditable
{
  constructor(private readonly failure: AuditEventMap['login.failed']) {
    super(
      ErrorCode.InvalidCredentials,
      HttpStatus.UNAUTHORIZED,
      INVALID_CREDENTIALS,
    );
  }

  toAuditRecord(): AuditRecord {
    return { event: 'login.failed', data: this.failure };
  }
}
