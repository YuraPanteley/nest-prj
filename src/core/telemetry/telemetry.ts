import { metrics, trace } from '@opentelemetry/api';

// One place for the tracer and the meter. These are only API objects: with the
// SDK off (no OTEL_EXPORTER_OTLP_ENDPOINT) they do nothing and cost nothing.
const NAME = 'nestjs-monolith';

export const tracer = trace.getTracer(NAME);
export const meter = metrics.getMeter(NAME);

/**
 * Login confirmation emails. Attributes are a small closed set (method,
 * source, result). Never put an email, user id or attempt id here: every new
 * value would create a new time series.
 */
export const loginChallengeEmails = meter.createCounter(
  'auth.login_challenge.emails',
  { description: 'Login confirmation emails, by method, source and result' },
);
