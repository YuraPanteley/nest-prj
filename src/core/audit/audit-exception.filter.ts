import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { ThrottlerException } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { toErrorResponse } from '@/core/errors/error-response';

import { RequestValidationException } from '@/core/validation/request-validation.exception';

import { isAuditable } from './audit-events';
import { AuditLogService } from './audit-log.service';

/**
 * The one global exception filter. It writes the audit record of an
 * exception and then builds the HTTP response in the single error format
 * of the API (see `toErrorResponse`).
 */
@Catch()
export class AuditExceptionFilter extends BaseExceptionFilter {
  private readonly errorLogger = new Logger('ExceptionsHandler');

  constructor(private readonly audit: AuditLogService) {
    super();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    this.writeAudit(exception, host);

    if (host.getType() !== 'http') {
      super.catch(exception, host);
      return;
    }

    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const { status, body } = toErrorResponse(exception, request.id);

    // Like Nest's default: an HttpException is an expected answer, anything
    // else is a bug and goes to the log with its stack (never to the client).
    if (!(exception instanceof HttpException) && status >= 500) {
      this.errorLogger.error(
        exception instanceof Error ? exception.message : String(exception),
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    void http.getResponse<FastifyReply>().status(status).send(body);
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
