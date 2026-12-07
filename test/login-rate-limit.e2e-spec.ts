import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp } from './helpers/create-test-app';

describe('Login rate limit (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    // A strict limit of its own, set before the app module is loaded.
    ({ app } = await createTestApp({
      LOGIN_THROTTLE_LIMIT: '3',
      LOGIN_THROTTLE_TTL: '60000',
    }));
    dataSource = app.get(DataSource);
    await dataSource.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    await app?.close();
  });

  const post = (url: string, body: object) =>
    app.inject({ method: 'POST', url, payload: body });

  it('answers 429 after the limit, before the body is checked, and leaves other routes alone', async () => {
    const invalid = { email: 'nope', password: 'x' };

    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      codes.push((await post('/auth/login', invalid)).statusCode);
    }
    // Three answered normally (400 for invalid input), the fourth is refused
    // by the limit and not by the validation.
    expect(codes).toEqual([400, 400, 400, 429]);

    // The login counter does not use up the registration routes.
    const resend = await post('/auth/register/resend', {
      email: 'nobody@example.com',
    });
    expect(resend.statusCode).toBe(400);
  });
});
