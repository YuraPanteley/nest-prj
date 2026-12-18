import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { trace } from '@opentelemetry/api';
import type { FastifyInstance } from 'fastify';

import { runWithRequestContext } from '@/core/app/request-context';
import { createRequestValidationException } from '@/core/validation/request-validation.exception';

/**
 * Setup shared by the real server (main.ts) and the e2e tests, so the tests
 * run the application exactly as it is configured in production.
 */
export function configureApp(app: INestApplication): void {
  // Everything that handles a request runs inside its context (see
  // request-context.ts), so the request id is available anywhere.
  const fastify = app.getHttpAdapter().getInstance() as FastifyInstance;
  fastify.addHook('onRequest', (request, reply, done) => {
    // The client (or support) can quote this id to find the audit records.
    void reply.header('x-request-id', request.id);
    // Our own id as an attribute of the trace (traceparent stays the real
    // trace context). No-op when telemetry is off. The id is already
    // validated in generateRequestId.
    trace.getActiveSpan()?.setAttribute('request.id', request.id);
    runWithRequestContext({ requestId: request.id }, done);
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: createRequestValidationException,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Monolith boilerplate API')
    .setDescription('User registration with email confirmation')
    .setVersion('1.0')
    .build();
  // The page is /docs, the JSON document is /docs-json.
  SwaggerModule.setup(
    'docs',
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );
}
