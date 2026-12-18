import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import compression from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import {
  initializeTransactionalContext,
  StorageDriver,
} from 'typeorm-transactional';

import { AppModule } from './core/app/app.module';
import { configureApp } from './core/app/configure-app';
import { generateRequestId } from './core/app/request-id';
import { ConfigService } from '@/core/config/config.service';
import { otelSdk } from './instrumentation';

async function bootstrap() {
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ genReqId: generateRequestId }),
  );

  await app.register(compression);

  configureApp(app);

  app.enableCors({
    origin: [
      'http://localhost:5174',
      'http://localhost:4200',
      'http://localhost:8080',
    ],
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
    preflightContinue: false,
    optionsSuccessStatus: 204,
  });

  const configService = app.get(ConfigService);

  await app.register(fastifyCookie, {
    secret: configService.get('COOKIE_SECRET'),
  });

  const port = configService.get('PORT');

  await app.listen(port);

  // Stop Nest first (finish requests, close DB), then flush the last
  // telemetry batch. We handle the signals ourselves instead of
  // enableShutdownHooks(), to control this order.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void shutdown(app);
    });
  }
}

async function shutdown(app: NestFastifyApplication) {
  try {
    await app.close();
    await otelSdk?.shutdown();
    process.exit(0);
  } catch (error) {
    console.error('Shutdown failed', error);
    process.exit(1);
  }
}

void bootstrap();
