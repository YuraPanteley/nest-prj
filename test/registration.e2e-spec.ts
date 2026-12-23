import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp, SentMail } from './helpers/create-test-app';
import { dataOf, errorOf } from './helpers/response';

const EMAIL = 'john@example.com';
const PASSWORD = 'Passw0rdX';

interface Pending {
  attemptId: string;
  code: string;
  token: string;
}

describe('Registration (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;
  let sentMails: SentMail[];
  let mailControl: { failing: boolean };

  beforeAll(async () => {
    ({ app, sentMails, mailControl } = await createTestApp());
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    // A dedicated database: start every test from an empty state.
    await dataSource.query('TRUNCATE users CASCADE');
    await dataSource.query(
      `UPDATE registration_settings
       SET confirmation_required = true, confirmation_method = 'otp'`,
    );
    sentMails.length = 0;
    mailControl.failing = false;
  });

  // ---- helpers -----------------------------------------------------------

  const post = (url: string, body: object) =>
    app.inject({ method: 'POST', url, payload: body });
  const register = (body: object = { email: EMAIL, password: PASSWORD }) =>
    post('/auth/register', body);
  const confirm = (body: object) => post('/auth/register/confirm', body);
  const resend = (email = EMAIL) => post('/auth/register/resend', { email });

  /** Registers a pending user and reads the secrets from the sent email. */
  async function registerPending(email = EMAIL): Promise<Pending> {
    const response = await register({ email, password: PASSWORD });
    expect(response.statusCode).toBe(202);
    const mail = sentMails[sentMails.length - 1];
    return {
      attemptId: dataOf<{ attemptId: string }>(response).attemptId,
      // The mail has ONE secret: the other one is empty.
      code: /Your code: (\d{6})/.exec(mail.text)?.[1] ?? '',
      token: /token=(\S+)/.exec(mail.text)?.[1] ?? '',
    };
  }

  async function userStatus(email = EMAIL): Promise<string | undefined> {
    const rows = await dataSource.query<{ status: string }[]>(
      'SELECT status FROM users WHERE email = $1',
      [email],
    );
    return rows[0]?.status;
  }

  const countRows = async (table: string): Promise<number> => {
    const rows = await dataSource.query<{ n: string }[]>(
      `SELECT count(*) AS n FROM ${table}`,
    );
    return Number(rows[0].n);
  };

  /** Pretends the last email was sent a while ago (cooldown / expiry). */
  const ageLastSend = (seconds: number) =>
    dataSource.query(
      `UPDATE registration_challenges
       SET last_sent_at = now() - make_interval(secs => $1)`,
      [seconds],
    );

  /** The server picks ONE way to confirm: the code or the link. */
  const setMethod = (method: 'otp' | 'magic_link') =>
    dataSource.query(
      'UPDATE registration_settings SET confirmation_method = $1',
      [method],
    );

  const statusesOf = (responses: { statusCode: number }[]) =>
    responses.map((r) => r.statusCode).sort((a, b) => a - b);

  // ---- register ----------------------------------------------------------

  describe('POST /auth/register', () => {
    it('answers 202 with an attempt id and emails only the code (method otp)', async () => {
      const response = await register({
        email: 'John@Example.com ',
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({
        confirmationRequired: true,
        method: 'otp',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(dataOf<{ attemptId: string }>(response).attemptId).toEqual(
        expect.any(String),
      );

      // The address was trimmed and lowercased; the mail has ONE secret.
      expect(sentMails).toHaveLength(1);
      expect(sentMails[0].to).toBe(EMAIL);
      expect(sentMails[0].text).toMatch(/Your code: \d{6}/);
      expect(sentMails[0].text).not.toContain('token=');
      expect(await userStatus()).toBe('pending');
    });

    it('emails only the link when the server method is magic_link', async () => {
      await setMethod('magic_link');

      const response = await register();

      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({ method: 'magic_link' });
      expect(sentMails[0].text).toContain('/register/confirm?token=');
      expect(sentMails[0].text).not.toMatch(/Your code/);
    });

    it('never has both methods: the table refuses a missing method while confirmation is on', async () => {
      await expect(
        dataSource.query(
          'UPDATE registration_settings SET confirmation_method = NULL',
        ),
      ).rejects.toThrow();
    });

    it('answers 201 and activates at once when confirmation is off', async () => {
      await dataSource.query(
        'UPDATE registration_settings SET confirmation_required = false',
      );

      const response = await register();

      expect(response.statusCode).toBe(201);
      expect(dataOf(response)).toEqual({
        id: expect.any(String) as string,
        email: EMAIL,
        status: 'active',
      });
      expect(sentMails).toHaveLength(0);
      expect(await countRows('registration_challenges')).toBe(0);
    });

    it('never returns the password or its hash, and stores only a hash', async () => {
      const response = await register();

      expect(response.body).not.toContain(PASSWORD);
      expect(response.body.toLowerCase()).not.toContain('hash');
      const rows = await dataSource.query<{ password_hash: string }[]>(
        'SELECT password_hash FROM users',
      );
      expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    });

    it('answers 409 for a taken email, whatever its case', async () => {
      await registerPending();
      sentMails.length = 0;

      const response = await register({
        email: 'JOHN@example.com',
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(409);
      expect(sentMails).toHaveLength(0);
      expect(await countRows('users')).toBe(1);
    });

    it('answers 400 for invalid input and creates nothing', async () => {
      const cases = [
        { email: 'nope', password: PASSWORD },
        { email: EMAIL, password: 'short1' },
        { email: EMAIL, password: 'onlyletters' },
        { email: EMAIL, password: '12345678' },
        { email: EMAIL, password: `a1${'x'.repeat(80)}` },
        { email: EMAIL, password: PASSWORD, unknownField: 'x' },
        {},
      ];

      for (const body of cases) {
        const response = await register(body);
        expect(response.statusCode).toBe(400);
        const error = errorOf(response);
        expect(error.code).toBe('VALIDATION_FAILED');
        expect(Array.isArray(error.details?.issues)).toBe(true);
      }
      expect(await countRows('users')).toBe(0);
      expect(sentMails).toHaveLength(0);
    });

    it('lets exactly one of simultaneous registrations of the same email win', async () => {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => register()),
      );

      expect(statusesOf(responses)).toEqual([202, 409, 409, 409, 409, 409]);
      expect(await countRows('users')).toBe(1);
      expect(await countRows('registration_challenges')).toBe(1);
      expect(sentMails).toHaveLength(1);
    });

    it('answers 503 but keeps the user and the attempt when the email cannot be sent', async () => {
      mailControl.failing = true;

      const response = await register();

      expect(response.statusCode).toBe(503);
      expect(await userStatus()).toBe('pending');
      expect(await countRows('registration_challenges')).toBe(1);

      // Resend delivers it once the mail works again.
      mailControl.failing = false;
      await ageLastSend(120);
      const retry = await resend();
      expect(retry.statusCode).toBe(202);
      expect(sentMails).toHaveLength(1);
    });
  });

  // ---- confirm by code ---------------------------------------------------

  describe('POST /auth/register/confirm with a code', () => {
    it('activates the user, and the same code cannot be used twice', async () => {
      const { attemptId, code } = await registerPending();

      const first = await confirm({ attemptId, code });
      expect(first.statusCode).toBe(200);
      expect(dataOf(first)).toEqual({
        id: expect.any(String) as string,
        email: EMAIL,
        status: 'active',
      });
      expect(await userStatus()).toBe('active');

      const second = await confirm({ attemptId, code });
      expect(second.statusCode).toBe(400);
    });

    it('closes the attempt after 5 wrong codes, even for the right code afterwards', async () => {
      const { attemptId, code } = await registerPending();
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i++) {
        const response = await confirm({ attemptId, code: wrong });
        expect(response.statusCode).toBe(400);
      }

      // The counter was saved by every failed request (no rollback).
      const rows = await dataSource.query<
        { attempts: number; consumed_reason: string }[]
      >('SELECT attempts, consumed_reason FROM registration_challenges');
      expect(rows[0]).toEqual({
        attempts: 5,
        consumed_reason: 'attempts_exhausted',
      });

      const late = await confirm({ attemptId, code });
      expect(late.statusCode).toBe(429);
      expect(await userStatus()).toBe('pending');
    });

    it('lets exactly one of simultaneous requests with the right code win', async () => {
      const { attemptId, code } = await registerPending();

      const responses = await Promise.all(
        Array.from({ length: 6 }, () => confirm({ attemptId, code })),
      );

      expect(statusesOf(responses)).toEqual([200, 400, 400, 400, 400, 400]);
    });

    it('answers 400 for an unknown attempt, an expired code and bad input', async () => {
      const { attemptId, code } = await registerPending();

      const unknown = await confirm({
        attemptId: '11111111-1111-4111-8111-111111111111',
        code,
      });
      expect(unknown.statusCode).toBe(400);

      await ageLastSend(11 * 60);
      const expired = await confirm({ attemptId, code });
      expect(expired.statusCode).toBe(400);
      expect(await userStatus()).toBe('pending');

      const bad = await confirm({ attemptId, code: '12ab' });
      expect(bad.statusCode).toBe(400);
    });
  });

  // ---- confirm by link ---------------------------------------------------

  describe('POST /auth/register/confirm with a token', () => {
    // The link exists only when the server method is magic_link.
    beforeEach(() => setMethod('magic_link'));

    it('activates the user, and the same link cannot be used twice', async () => {
      const { token } = await registerPending();

      const first = await confirm({ token });
      expect(first.statusCode).toBe(200);
      expect(dataOf(first)).toMatchObject({ email: EMAIL, status: 'active' });

      const second = await confirm({ token });
      expect(second.statusCode).toBe(400);
    });

    it('lets exactly one of simultaneous requests with the same token win', async () => {
      const { token } = await registerPending();

      const responses = await Promise.all(
        Array.from({ length: 6 }, () => confirm({ token })),
      );

      expect(statusesOf(responses)).toEqual([200, 400, 400, 400, 400, 400]);
    });

    it('answers 400 for an unknown or expired token', async () => {
      const { token } = await registerPending();

      const unknown = await confirm({ token: 'x'.repeat(43) });
      expect(unknown.statusCode).toBe(400);

      await ageLastSend(11 * 60);
      const expired = await confirm({ token });
      expect(expired.statusCode).toBe(400);
      expect(await userStatus()).toBe('pending');
    });

    it('rolls the token back when the user is no longer pending', async () => {
      const { token } = await registerPending();
      await dataSource.query("UPDATE users SET status = 'blocked'");

      const response = await confirm({ token });

      expect(response.statusCode).toBe(400);
      // The failed request must not have used the token up.
      const rows = await dataSource.query<{ consumed_at: Date | null }[]>(
        'SELECT consumed_at FROM registration_challenges',
      );
      expect(rows[0].consumed_at).toBeNull();
    });
  });

  // ---- resend ------------------------------------------------------------

  describe('POST /auth/register/resend', () => {
    it('answers 429 right after registration, then 202 after the cooldown', async () => {
      await registerPending();
      sentMails.length = 0;

      const tooEarly = await resend();
      expect(tooEarly.statusCode).toBe(429);
      expect(sentMails).toHaveLength(0);

      await ageLastSend(61);
      const response = await resend();
      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({
        confirmationRequired: true,
        method: 'otp',
      });
      expect(sentMails).toHaveLength(1);
    });

    it('invalidates the old code and works with the new one (otp)', async () => {
      const old = await registerPending();
      await ageLastSend(61);
      const response = await resend();
      expect(response.statusCode).toBe(202);
      const fresh = {
        code: /Your code: (\d{6})/.exec(sentMails[1].text)![1],
        attemptId: dataOf<{ attemptId: string }>(response).attemptId,
      };

      // The old code stops working (unless, by chance, it is the same number).
      if (old.code !== fresh.code) {
        const stale = await confirm({
          attemptId: fresh.attemptId,
          code: old.code,
        });
        expect(stale.statusCode).toBe(400);
      }
      const done = await confirm({
        attemptId: fresh.attemptId,
        code: fresh.code,
      });
      expect(done.statusCode).toBe(200);
    });

    it('invalidates the old link and works with the new one (magic_link)', async () => {
      await setMethod('magic_link');
      const old = await registerPending();
      await ageLastSend(61);
      const response = await resend();
      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({ method: 'magic_link' });
      const freshToken = /token=(\S+)/.exec(sentMails[1].text)![1];

      expect((await confirm({ token: old.token })).statusCode).toBe(400);
      expect((await confirm({ token: freshToken })).statusCode).toBe(200);
    });

    it('answers 400 for an unknown email and for an active user', async () => {
      const unknown = await resend('nobody@example.com');
      expect(unknown.statusCode).toBe(400);

      const { attemptId, code } = await registerPending();
      await confirm({ attemptId, code });
      sentMails.length = 0;

      const active = await resend();
      expect(active.statusCode).toBe(400);
      expect(sentMails).toHaveLength(0);
    });

    it('still works when confirmation was switched off after registration', async () => {
      await registerPending();
      await dataSource.query(
        'UPDATE registration_settings SET confirmation_required = false',
      );
      await ageLastSend(61);

      const response = await resend();

      expect(response.statusCode).toBe(202);
      expect(await userStatus()).toBe('pending');
    });
  });

  // ---- API documentation -------------------------------------------------

  describe('Swagger document', () => {
    it('describes the registration routes and the shape of the real answers', async () => {
      const docs = await app.inject({ method: 'GET', url: '/docs-json' });
      expect(docs.statusCode).toBe(200);
      const document = docs.json<{
        paths: Record<string, unknown>;
        components: {
          schemas: Record<string, { properties: Record<string, unknown> }>;
        };
      }>();

      expect(Object.keys(document.paths)).toEqual(
        expect.arrayContaining([
          '/auth/register',
          '/auth/register/confirm',
          '/auth/register/resend',
        ]),
      );

      // The keys of the real 202 and 200 answers match the documented schemas.
      const pending = await register();
      expect(Object.keys(dataOf<object>(pending)).sort()).toEqual(
        Object.keys(
          document.components.schemas.ConfirmationRequired.properties,
        ).sort(),
      );

      await setMethod('magic_link');
      const { token } = await registerPending('jane@example.com');
      const confirmed = await confirm({ token });
      expect(Object.keys(dataOf<object>(confirmed)).sort()).toEqual(
        Object.keys(
          document.components.schemas.AccountSummary.properties,
        ).sort(),
      );
    });
  });
});
