import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { createRequestValidationException } from '@/core/validation/request-validation.exception';

/**
 * Setup shared by the real server (main.ts) and the e2e tests, so the tests
 * run the application exactly as it is configured in production.
 */
export function configureApp(app: INestApplication): void {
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
