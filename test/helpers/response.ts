import type { LightMyRequestResponse } from 'fastify';

/** The shape of every error body of the API (see toErrorResponse). */
export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  meta: { requestId: string };
}

/** The result of a successful response: `{ data, meta }` -> `data`. */
export function dataOf<T = Record<string, unknown>>(
  response: LightMyRequestResponse,
): T {
  return response.json<{ data: T }>().data;
}

/** The `error` of an error response: `{ error: { code, message } }`. */
export function errorOf(response: LightMyRequestResponse): ErrorBody['error'] {
  return response.json<ErrorBody>().error;
}
