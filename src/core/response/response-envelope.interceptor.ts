import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { map, Observable } from 'rxjs';

import type { ResponseMeta } from '@/core/errors/error-response';

/** The body of EVERY successful response: the result in `data`. */
export interface ResponseEnvelope<T> {
  data: T;
  meta: ResponseMeta;
}

/**
 * Global interceptor: wraps what a controller returns into
 * `{ data, meta: { requestId } }`, so every response has one shape (the
 * errors have theirs, see `toErrorResponse`).
 *
 * `undefined` (a 204 without a body) stays empty.
 */
@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<
  T,
  ResponseEnvelope<T> | undefined
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ResponseEnvelope<T> | undefined> {
    if (context.getType() !== 'http') {
      return next.handle() as Observable<undefined>;
    }

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    return next
      .handle()
      .pipe(
        map((data) =>
          data === undefined
            ? undefined
            : { data, meta: { requestId: request.id } },
        ),
      );
  }
}
