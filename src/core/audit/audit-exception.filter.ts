import { ArgumentsHost, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { ThrottlerException } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';

import { RequestValidationException } from '@/core/validation/request-validation.exception';

import { isAuditable } from './audit-events';
import { AuditLogService } from './audit-log.service';

/**
 * Global filter. It writes the audit record of an exception and then lets
 * Nest's default handling build the HTTP response, so the responses of the
 * API do not change.
 */
@Catch()
export class AuditExceptionFilter extends BaseExceptionFilter {
  constructor(private readonly audit: AuditLogService) {
    super();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    this.writeAudit(exception, host);
    super.catch(exception, host);
  }

  private writeAudit(exception: unknown, host: ArgumentsHost): void {
    if (isAuditable(exception)) {
      this.audit.logRecord(exception.toAuditRecord());
      return;
    }

    if (host.getType() !== 'http') {
      return;
    }

    const request = host.switchToHttp().getRequest<FastifyRequest>();
    const method = request.method;
    // The route pattern (`/users/:id`), not the URL with real values.
    const route = request.routeOptions?.url ?? 'unknown';

    if (exception instanceof ThrottlerException) {
      this.audit.log('request.rate_limited', { method, route });
      return;
    }

    if (exception instanceof RequestValidationException) {
      this.audit.log('request.validation_failed', {
        method,
        route,
        fields: exception.fields,
      });
    }
  }
}
