import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';

// This file must import nothing from the app: it is loaded BEFORE NestJS,
// Fastify and the DB driver, so that OpenTelemetry can patch them.
// Endpoint, headers and service name come from the standard env variables
// (OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_SERVICE_NAME, ...).

// No endpoint configured (tests, plain local run) -> telemetry is off.
const enabled = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);

export const otelSdk = enabled
  ? new NodeSDK({
      serviceName: process.env.OTEL_SERVICE_NAME ?? 'nestjs-monolith',
      traceExporter: new OTLPTraceExporter(),
      metricReaders: [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter(),
        }),
      ],
      instrumentations: [
        getNodeAutoInstrumentations({
          // Too noisy: a span for every file read / DNS lookup.
          '@opentelemetry/instrumentation-fs': { enabled: false },
          '@opentelemetry/instrumentation-dns': { enabled: false },
        }),
      ],
    })
  : undefined;

otelSdk?.start();
