import { Injectable, Logger } from '@nestjs/common';

import { getRequestId } from '@/core/app/request-context';

import { AuditEvent, AuditEventMap, AuditRecord } from './audit-events';

/** `john@example.com` -> `j***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) {
    return '***';
  }
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * One place for audit records. Each record is a single JSON line on stdout
 * (collected by the log infrastructure). Failures are logged as warnings.
 * To move the records to a database later, only this class changes.
 */
@Injectable()
export class AuditLogService {
  private readonly logger = new Logger('Audit');

  log<E extends AuditEvent>(event: E, data: AuditEventMap[E]): void {
    this.write(event, data);
  }

  /** For exceptions that describe themselves, see `Auditable`. */
  logRecord(record: AuditRecord): void {
    this.write(record.event, record.data);
  }

  private write(event: AuditEvent, data: object): void {
    const record: Record<string, unknown> = {
      ts: new Date().toISOString(),
      // `undefined` outside of an HTTP request: JSON.stringify drops the field.
      requestId: getRequestId(),
      event,
      ...data,
    };
    if (typeof record.email === 'string') {
      record.email = maskEmail(record.email);
    }

    const line = JSON.stringify(record);
    if (/(failed|rejected|rate_limited)$/.test(event)) {
      this.logger.warn(line);
    } else {
      this.logger.log(line);
    }
  }
}
