import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';

import { ResponseEnvelopeInterceptor } from '../response-envelope.interceptor';

function contextOf(type: string, requestId = 'req-12345678') {
  return {
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => ({ id: requestId }) }),
  } as unknown as ExecutionContext;
}

const handlerReturning = (value: unknown): CallHandler => ({
  handle: () => of(value),
});

describe('ResponseEnvelopeInterceptor', () => {
  const interceptor = new ResponseEnvelopeInterceptor();

  it('wraps the result into data and meta.requestId', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(
        contextOf('http'),
        handlerReturning({ id: '1', email: 'a@b.c' }),
      ),
    );

    expect(result).toEqual({
      data: { id: '1', email: 'a@b.c' },
      meta: { requestId: 'req-12345678' },
    });
  });

  it('keeps null as data', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(contextOf('http'), handlerReturning(null)),
    );

    expect(result).toEqual({ data: null, meta: { requestId: 'req-12345678' } });
  });

  it('leaves an empty answer (204) empty', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(contextOf('http'), handlerReturning(undefined)),
    );

    expect(result).toBeUndefined();
  });

  it('does not touch anything that is not HTTP', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(contextOf('rpc'), handlerReturning({ a: 1 })),
    );

    expect(result).toEqual({ a: 1 });
  });
});
