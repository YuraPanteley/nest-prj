import { randomUUID } from 'crypto';
import type { IncomingHttpHeaders } from 'http';

const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Fastify `genReqId`: the id of one HTTP request.
 *
 * A `x-request-id` sent by a proxy or a client is reused, so a request can be
 * followed across systems, but only when it looks harmless. The value ends up
 * in log lines, so anything else (spaces, quotes, line breaks, huge strings)
 * is replaced by a fresh UUID.
 */
export function generateRequestId(req: {
  headers: IncomingHttpHeaders;
}): string {
  const incoming = req.headers['x-request-id'];
  if (typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}
