import { HttpStatus } from '@nestjs/common';

import {
  Auditable,
  AuditRecord,
  JwtRejectionReason,
} from '@/core/audit/audit-events';
import { ApiException } from '@/core/errors/api-exception';
import { ErrorCode } from '@/core/errors/error-code';

/** The only thing a client ever learns about a refused token. */
export const INVALID_TOKEN = 'Invalid or missing token';

/**
 * A token is missing, broken, forged, expired or belongs to a user who may no
 * longer sign in. The response is the same general 401 for all of them, so
 * nobody can learn what exactly was wrong with a token. The category goes to
 * the audit log only, written by the global AuditExceptionFilter. Nothing
 * here may hold the token itself.
 */
export class InvalidTokenException extends ApiException implements Auditable {
  constructor(
    private readonly reason: JwtRejectionReason,
    private readonly userId?: string,
  ) {
    super(ErrorCode.InvalidToken, HttpStatus.UNAUTHORIZED, INVALID_TOKEN);
  }

  toAuditRecord(): AuditRecord {
    return {
      event: 'jwt.rejected',
      data: { reason: this.reason, userId: this.userId },
    };
  }
}
