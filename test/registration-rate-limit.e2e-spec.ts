import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp } from './helpers/create-test-app';

describe('Registration rate limit (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    // A strict limit of its own, set before the app module is loaded.
    ({ app } = await createTestApp({
      REGISTRATION_THROTTLE_LIMIT: '3',
      REGISTRATION_THROTTLE_TTL: '60000',
    }));
    dataSource = app.get(DataSource);
    await dataSource.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    await app?.close();
  });

  const post = (url: string, body: object) =>
    app.inject({ method: 'POST', url, payload: body });

  it('answers 429 after the limit, with a counter of its own for each route', async () => {
    const invalid = { email: 'nope', password: 'x' };

    const first: number[] = [];
    for (let i = 0; i < 4; i++) {
      first.push((await post('/auth/register', invalid)).statusCode);
    }
    // Three answered normally (400 for invalid input), the fourth is refused.
    expect(first).toEqual([400, 400, 400, 429]);

    // The other routes of the controller are not used up by /auth/register.
    const resend = await post('/auth/register/resend', {
      email: 'nobody@example.com',
    });
    expect(resend.statusCode).toBe(400);
  });
});
