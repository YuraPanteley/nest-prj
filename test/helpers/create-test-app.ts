import fastifyCookie from '@fastify/cookie';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  initializeTransactionalContext,
  StorageDriver,
} from 'typeorm-transactional';

import { configureApp } from '@/core/app/configure-app';
import { generateRequestId } from '@/core/app/request-id';
import { MailService } from '@/core/mail/mail.service';

export interface SentMail {
  to: string;
  subject: string;
  text: string;
}

export interface TestApp {
  app: NestFastifyApplication;
  /** Every email the app tried to send successfully, in order. */
  sentMails: SentMail[];
  /** While true, sending an email fails like a broken SMTP server. */
  mailControl: { failing: boolean };
}

/**
 * The real application on a real database, except the email transport:
 * mails are collected in `sentMails` instead of going to an SMTP server.
 * Pipes and Swagger come from `configureApp`, the same as in production.
 *
 * `env` overrides environment variables before the app module is loaded
 * (the configuration is read when the module is imported).
 */
export async function createTestApp(
  env: Record<string, string> = {},
): Promise<TestApp> {
  Object.assign(process.env, env);

  // Must be called once per process, before the Nest app is created.
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  // Loaded here, after the env overrides, not at the top of the file.
  // `require` and not `import()`: jest does not run dynamic imports here.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { AppModule } =
    require('@/core/app/app.module') as typeof import('@/core/app/app.module');
  /* eslint-enable @typescript-eslint/no-require-imports */

  const sentMails: SentMail[] = [];
  const mailControl = { failing: false };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue({
      send: (mail: SentMail) => {
        if (mailControl.failing) {
          return Promise.reject(new Error('smtp down'));
        }
        sentMails.push(mail);
        return Promise.resolve();
      },
    })
    .compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ genReqId: generateRequestId }),
  );
  // main.ts registers the same plugin; login sets cookies through it.
  await app.register(fastifyCookie);
  configureApp(app);

  await app.init();
  // Fastify must finish loading its routes before the first request.
  await app.getHttpAdapter().getInstance().ready();

  return { app, sentMails, mailControl };
}
