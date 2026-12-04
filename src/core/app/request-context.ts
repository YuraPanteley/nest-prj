import { AsyncLocalStorage } from 'async_hooks';

interface RequestContext {
  requestId: string;
}

/**
 * Data that belongs to the HTTP request being handled right now. Everything
 * that runs inside `runWithRequestContext` (controllers, services, the audit
 * log) can read it without receiving it as an argument. Two requests handled
 * at the same time never see each other's data.
 */
const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext(
  context: RequestContext,
  callback: () => void,
): void {
  storage.run(context, callback);
}

/** The id of the current request, or `undefined` outside of a request. */
export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
