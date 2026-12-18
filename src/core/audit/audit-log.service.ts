import { Injectable, Logger } from '@nestjs/common';
import { trace } from '@opentelemetry/api';

import { getRequestId } from '@/core/app/request-context';

import { AuditEmailHasher } from './audit-email-hasher.service';
import { AuditEvent, AuditEventMap, AuditRecord } from './audit-events';

/**
 * One place for audit records. Each record is a single JSON line on stdout
 * (collected by the log infrastructure). Failures are logged as warnings.
 * To move the records to a database later, only this class changes.
 */
@Injectable()
export class AuditLogService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly emailHasher: AuditEmailHasher) {}

  log<E extends AuditEvent>(event: E, data: AuditEventMap[E]): void {
    this.write(event, data);
  }

  /** For exceptions that describe themselves, see `Auditable`. */
  logRecord(record: AuditRecord): void {
    this.write(record.event, record.data);
  }

  private write(event: AuditEvent, data: object): void {
    // Only when telemetry is on and a span is active; otherwise undefined.
    const spanContext = trace.getActiveSpan()?.spanContext();
    const record: Record<string, unknown> = {
      ts: new Date().toISOString(),
      // `undefined` outside of an HTTP request: JSON.stringify drops the field.
      requestId: getRequestId(),
      // Lets an audit line be found from a trace and the other way round.
      traceId: spanContext?.traceId,
      spanId: spanContext?.spanId,
      event,
      ...data,
    };
    // The address itself never reaches the log, only its irreversible id.
    if (typeof record.email === 'string') {
      record.emailHash = this.emailHasher.hash(record.email);
      delete record.email;
    }

    const line = JSON.stringify(record);
    if (/(failed|rejected|rate_limited)$/.test(event)) {
      this.logger.warn(line);
    } else {
      this.logger.log(line);
    }
  }
}
