import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp, SentMail } from './helpers/create-test-app';
import { dataOf, errorOf } from './helpers/response';

const EMAIL = 'john@example.com';
const PASSWORD = 'Passw0rdX';

interface ChallengeRow {
  id: string;
  method: string;
  code_hash: string | null;
  token_hash: string | null;
  attempts: number;
  consumed_at: Date | null;
  consumed_reason: string | null;
}

interface Required {
  confirmationRequired: true;
  method: string;
  attemptId: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/**
 * Login with the email confirmation on and the method `otp`. The magic-link
 * method has its own file: the method is read from the environment when the
 * app is created, so one app serves one method.
 */
describe('Login email confirmation by code (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;
  let sentMails: SentMail[];
  let mailControl: { failing: boolean };

  beforeAll(async () => {
    ({ app, sentMails, mailControl } = await createTestApp({
      LOGIN_EMAIL_CONFIRMATION_ENABLED: 'true',
      LOGIN_EMAIL_CONFIRMATION_METHOD: 'otp',
    }));
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE users CASCADE');
    // Registration without its own confirmation: the user is active at once.
    await dataSource.query(
      `UPDATE registration_settings SET confirmation_required = false`,
    );
    sentMails.length = 0;
    mailControl.failing = false;
    const registered = await post('/auth/register', {
      email: EMAIL,
      password: PASSWORD,
    });
    expect(registered.statusCode).toBe(201);
  });

  // ---- helpers -----------------------------------------------------------

  const post = (url: string, body: object, cookies?: Record<string, string>) =>
    app.inject({ method: 'POST', url, payload: body, cookies });
  const login = (password = PASSWORD) =>
    post('/auth/login', { email: EMAIL, password });
  const confirm = (attemptId: string, code: string) =>
    post('/auth/login/confirm/otp', { attemptId, code });
  const resend = (attemptId: string) =>
    post('/auth/login/resend', { attemptId });

  const lastCode = (): string => {
    const mail = sentMails[sentMails.length - 1];
    return /Your code: (\d{6})/.exec(mail.text)![1];
  };

  const rows = () =>
    dataSource.query<ChallengeRow[]>(
      'SELECT * FROM login_challenges ORDER BY created_at',
    );

  /** Pretends the last email was sent a while ago (pause / expiry). */
  const ageLastSend = (seconds: number) =>
    dataSource.query(
      `UPDATE login_challenges
          SET last_sent_at = now() - make_interval(secs => $1)
        WHERE consumed_at IS NULL`,
      [seconds],
    );

  /** A first login, giving the attempt and the code from the email. */
  async function startLogin(): Promise<{ attemptId: string; code: string }> {
    const response = await login();
    expect(response.statusCode).toBe(202);
    return {
      attemptId: dataOf<Required>(response).attemptId,
      code: lastCode(),
    };
  }

  const statusesOf = (responses: { statusCode: number }[]) =>
    responses.map((r) => r.statusCode).sort((a, b) => a - b);

  const hasNoAuthCookies = (response: { cookies: { name: string }[] }) =>
    expect(
      response.cookies.filter((c) =>
        ['access_token', 'refresh_token'].includes(c.name),
      ),
    ).toHaveLength(0);

  // ---- POST /auth/login --------------------------------------------------

  describe('POST /auth/login', () => {
    it('answers 202 with the attempt data, sets no cookie and emails the code', async () => {
      const response = await login();

      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({
        confirmationRequired: true,
        method: 'otp',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      hasNoAuthCookies(response);
      expect(response.body).not.toMatch(/jwt|token/i);
      expect(sentMails).toHaveLength(1);
      expect(sentMails[0].to).toBe(EMAIL);
      expect(sentMails[0].text).toMatch(/Your code: \d{6}/);
    });

    it('stores only the hash of the code, never the code', async () => {
      const { code } = await startLogin();

      const [row] = await rows();
      expect(row.method).toBe('otp');
      expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.code_hash).not.toContain(code);
      expect(row.token_hash).toBeNull();
      expect(JSON.stringify(row)).not.toContain(code);
    });

    it('answers the neutral 401 for a wrong password: no attempt, no email', async () => {
      const response = await login('WrongPassw0rd');

      expect(response.statusCode).toBe(401);
      expect(await rows()).toHaveLength(0);
      expect(sentMails).toHaveLength(0);
    });

    it('answers the neutral 401 for a blocked user: no attempt, no email', async () => {
      await dataSource.query(`UPDATE users SET status = 'blocked'`);

      const response = await login();

      expect(response.statusCode).toBe(401);
      expect(await rows()).toHaveLength(0);
      expect(sentMails).toHaveLength(0);
    });

    it('answers 429 with the seconds left when the last email is younger than 60 s, and does nothing', async () => {
      await startLogin();

      const response = await login();

      expect(response.statusCode).toBe(429);
      const error = errorOf(response);
      expect(error.code).toBe('LOGIN_CHALLENGE_COOLDOWN');
      const seconds = error.details?.retryAfterSeconds as number;
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(60);
      expect(await rows()).toHaveLength(1);
      expect(sentMails).toHaveLength(1);
      hasNoAuthCookies(response);
    });

    it('after the pause closes the old attempt, creates a new one and the old code stops working', async () => {
      const first = await startLogin();
      await ageLastSend(61);

      const second = await startLogin();

      expect(second.attemptId).not.toBe(first.attemptId);
      const all = await rows();
      expect(all).toHaveLength(2);
      expect(all[0].consumed_reason).toBe('superseded');
      expect(all[1].consumed_at).toBeNull();
      // The old attempt cannot be confirmed, not even with its right code.
      const old = await confirm(first.attemptId, first.code);
      expect(old.statusCode).toBe(400);
      hasNoAuthCookies(old);
    });

    it('lets only one of two parallel logins through, with one open attempt', async () => {
      const responses = await Promise.all([login(), login()]);

      expect(statusesOf(responses)).toEqual([202, 429]);
      const open = (await rows()).filter((r) => r.consumed_at === null);
      expect(open).toHaveLength(1);
      expect(sentMails).toHaveLength(1);
    });

    it('answers 503 and keeps the attempt when the email cannot be sent, and resend delivers it later', async () => {
      mailControl.failing = true;

      const failed = await login();

      expect(failed.statusCode).toBe(503);
      hasNoAuthCookies(failed);
      const [row] = await rows();
      expect(row.consumed_at).toBeNull();

      mailControl.failing = false;
      await ageLastSend(61);
      const again = await resend(row.id);
      expect(again.statusCode).toBe(202);
      const done = await confirm(row.id, lastCode());
      expect(done.statusCode).toBe(200);
    });
  });

  // ---- POST /auth/login/confirm/otp --------------------------------------

  describe('POST /auth/login/confirm/otp', () => {
    it('with the right code answers 200, sets both cookies and closes the attempt', async () => {
      const { attemptId, code } = await startLogin();

      const response = await confirm(attemptId, code);

      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({
        email: EMAIL,
        status: 'active',
      });
      const names = response.cookies.map((c) => c.name).sort();
      expect(names).toEqual(['access_token', 'refresh_token']);
      expect(response.body).not.toContain('eyJ');
      const [row] = await rows();
      expect(row.consumed_reason).toBe('confirmed');
    });

    it('issues a session that works: the refresh cookie is accepted', async () => {
      const { attemptId, code } = await startLogin();
      const response = await confirm(attemptId, code);
      const refreshCookie = response.cookies.find(
        (c) => c.name === 'refresh_token',
      )!;

      const refreshed = await post(
        '/auth/refresh',
        {},
        {
          refresh_token: refreshCookie.value,
        },
      );

      expect(refreshed.statusCode).toBe(200);
    });

    it('does not accept the same code twice', async () => {
      const { attemptId, code } = await startLogin();
      await confirm(attemptId, code);

      const second = await confirm(attemptId, code);

      expect(second.statusCode).toBe(400);
      hasNoAuthCookies(second);
    });

    it('answers the neutral 400 for a wrong code and counts the try', async () => {
      const { attemptId, code } = await startLogin();
      const wrong = code === '000000' ? '111111' : '000000';

      const response = await confirm(attemptId, wrong);

      expect(response.statusCode).toBe(400);
      expect(errorOf(response)).toEqual({
        code: 'LOGIN_CONFIRMATION_INVALID',
        message: 'Invalid or expired confirmation',
      });
      hasNoAuthCookies(response);
      const [row] = await rows();
      expect(row.attempts).toBe(1);
      expect(row.consumed_at).toBeNull();
    });

    it('answers the same 400 for an unknown attempt', async () => {
      const response = await confirm(
        '6f1c1a52-8d0e-4c3b-9d3e-2f6f0c2a7b11',
        '123456',
      );

      expect(response.statusCode).toBe(400);
      expect(errorOf(response)).toEqual({
        code: 'LOGIN_CONFIRMATION_INVALID',
        message: 'Invalid or expired confirmation',
      });
    });

    it('closes the attempt after 5 wrong codes: then even the right code gets 429', async () => {
      const { attemptId, code } = await startLogin();
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i++) {
        expect((await confirm(attemptId, wrong)).statusCode).toBe(400);
      }
      const after = await confirm(attemptId, code);

      expect(after.statusCode).toBe(429);
      hasNoAuthCookies(after);
      const [row] = await rows();
      expect(row.consumed_reason).toBe('attempts_exhausted');
    });

    it('does not count more than 5 tries in parallel', async () => {
      const { attemptId, code } = await startLogin();
      const wrong = code === '000000' ? '111111' : '000000';

      await Promise.all(
        Array.from({ length: 12 }, () => confirm(attemptId, wrong)),
      );

      const [row] = await rows();
      expect(row.attempts).toBeLessThanOrEqual(5);
      expect(row.consumed_reason).toBe('attempts_exhausted');
    });

    it('refuses a code older than 10 minutes', async () => {
      const { attemptId, code } = await startLogin();
      await ageLastSend(601);

      const response = await confirm(attemptId, code);

      expect(response.statusCode).toBe(400);
      hasNoAuthCookies(response);
    });

    it('lets only one of two parallel right codes in', async () => {
      const { attemptId, code } = await startLogin();

      const responses = await Promise.all([
        confirm(attemptId, code),
        confirm(attemptId, code),
      ]);

      expect(statusesOf(responses)).toEqual([200, 400]);
    });

    it('refuses the right code if the user was blocked meanwhile', async () => {
      const { attemptId, code } = await startLogin();
      await dataSource.query(`UPDATE users SET status = 'blocked'`);

      const response = await confirm(attemptId, code);

      expect(response.statusCode).toBe(400);
      hasNoAuthCookies(response);
    });

    it.each([
      ['no body', undefined],
      ['a code of 5 digits', { attemptId: 'x', code: '12345' }],
    ])('answers 400 for %s', async (_n, body) => {
      const response = await post(
        '/auth/login/confirm/otp',
        body as unknown as object,
      );

      expect(response.statusCode).toBe(400);
    });

    it('answers 400 for the magic-link route when the token is unknown', async () => {
      const response = await post('/auth/login/confirm/magic-link', {
        token: 'not-a-token',
      });

      expect(response.statusCode).toBe(400);
      hasNoAuthCookies(response);
    });
  });

  // ---- POST /auth/login/resend -------------------------------------------

  describe('POST /auth/login/resend', () => {
    it('answers 429 with the seconds left before 60 s and sends nothing', async () => {
      const { attemptId } = await startLogin();

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(429);
      expect(errorOf(response).code).toBe('LOGIN_RESEND_TOO_EARLY');
      expect(
        errorOf(response).details?.retryAfterSeconds as number,
      ).toBeGreaterThan(0);
      expect(sentMails).toHaveLength(1);
    });

    it('after 60 s sends a new code for the same attempt and the old code stops working', async () => {
      const { attemptId, code: oldCode } = await startLogin();
      await ageLastSend(61);

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({
        confirmationRequired: true,
        method: 'otp',
        attemptId,
        resendAfterSeconds: 60,
      });
      expect(sentMails).toHaveLength(2);
      const newCode = lastCode();
      expect(await rows()).toHaveLength(1);

      if (newCode !== oldCode) {
        expect((await confirm(attemptId, oldCode)).statusCode).toBe(400);
      }
      const done = await confirm(attemptId, newCode);
      expect(done.statusCode).toBe(200);
    });

    it('restarts the wrong-code counter', async () => {
      const { attemptId, code } = await startLogin();
      const wrong = code === '000000' ? '111111' : '000000';
      await confirm(attemptId, wrong);
      await confirm(attemptId, wrong);
      await ageLastSend(61);

      await resend(attemptId);

      const [row] = await rows();
      expect(row.attempts).toBe(0);
    });

    it('revives an attempt that only expired (older than 10 minutes)', async () => {
      const { attemptId } = await startLogin();
      await ageLastSend(700);

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(202);
      expect((await confirm(attemptId, lastCode())).statusCode).toBe(200);
    });

    it('answers the neutral 400 for an unknown attempt', async () => {
      const response = await resend('6f1c1a52-8d0e-4c3b-9d3e-2f6f0c2a7b11');

      expect(response.statusCode).toBe(400);
      expect(sentMails).toHaveLength(0);
    });

    it('answers the neutral 400 for a closed attempt', async () => {
      const { attemptId, code } = await startLogin();
      await confirm(attemptId, code);
      sentMails.length = 0;

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(400);
      expect(sentMails).toHaveLength(0);
    });

    it('sends nothing when the user was blocked meanwhile', async () => {
      const { attemptId } = await startLogin();
      await ageLastSend(61);
      await dataSource.query(`UPDATE users SET status = 'blocked'`);
      sentMails.length = 0;

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(400);
      expect(sentMails).toHaveLength(0);
    });

    it('lets only one of two parallel resends through', async () => {
      const { attemptId } = await startLogin();
      await ageLastSend(61);
      sentMails.length = 0;

      const responses = await Promise.all([
        resend(attemptId),
        resend(attemptId),
      ]);

      expect(statusesOf(responses)).toEqual([202, 429]);
      expect(sentMails).toHaveLength(1);
    });
  });
});
