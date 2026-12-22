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
  consumed_at: Date | null;
  consumed_reason: string | null;
}

/**
 * Login with the email confirmation on and the method `magic_link`. Its own
 * file because the method is read from the environment when the app is
 * created (see login-confirmation.e2e-spec.ts for the code method).
 */
describe('Login email confirmation by link (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;
  let sentMails: SentMail[];

  beforeAll(async () => {
    ({ app, sentMails } = await createTestApp({
      LOGIN_EMAIL_CONFIRMATION_ENABLED: 'true',
      LOGIN_EMAIL_CONFIRMATION_METHOD: 'magic_link',
    }));
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE users CASCADE');
    await dataSource.query(
      `UPDATE registration_settings SET confirmation_required = false`,
    );
    sentMails.length = 0;
    const registered = await post('/auth/register', {
      email: EMAIL,
      password: PASSWORD,
    });
    expect(registered.statusCode).toBe(201);
  });

  const post = (url: string, body: object) =>
    app.inject({ method: 'POST', url, payload: body });
  const login = () => post('/auth/login', { email: EMAIL, password: PASSWORD });
  const confirm = (token: string) =>
    post('/auth/login/confirm/magic-link', { token });
  const resend = (attemptId: string) =>
    post('/auth/login/resend', { attemptId });

  const lastToken = (): string => {
    const mail = sentMails[sentMails.length - 1];
    return /token=(\S+)/.exec(mail.text)![1];
  };

  const rows = () =>
    dataSource.query<ChallengeRow[]>(
      'SELECT * FROM login_challenges ORDER BY created_at',
    );

  const ageLastSend = (seconds: number) =>
    dataSource.query(
      `UPDATE login_challenges
          SET last_sent_at = now() - make_interval(secs => $1)
        WHERE consumed_at IS NULL`,
      [seconds],
    );

  async function startLogin(): Promise<{ attemptId: string; token: string }> {
    const response = await login();
    expect(response.statusCode).toBe(202);
    return {
      attemptId: dataOf<{ attemptId: string }>(response).attemptId,
      token: lastToken(),
    };
  }

  const authCookies = (response: { cookies: { name: string }[] }) =>
    response.cookies
      .map((c) => c.name)
      .filter((name) => ['access_token', 'refresh_token'].includes(name));

  it('answers 202 with method magic_link, emails a link without a code and sets no cookie', async () => {
    const response = await login();

    expect(response.statusCode).toBe(202);
    expect(dataOf(response)).toMatchObject({
      confirmationRequired: true,
      method: 'magic_link',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(authCookies(response)).toHaveLength(0);
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0].text).toMatch(/\/login\/confirm\?token=\S{43}/);
    expect(sentMails[0].text).not.toMatch(/Your code/);
  });

  it('stores only the hash of the token', async () => {
    const { token } = await startLogin();

    const [row] = await rows();
    expect(row.method).toBe('magic_link');
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.token_hash).not.toContain(token);
    expect(row.code_hash).toBeNull();
  });

  it('with the right token answers 200, sets both cookies and closes the attempt', async () => {
    const { token } = await startLogin();

    const response = await confirm(token);

    expect(response.statusCode).toBe(200);
    expect(dataOf(response)).toMatchObject({ email: EMAIL, status: 'active' });
    expect(authCookies(response).sort()).toEqual([
      'access_token',
      'refresh_token',
    ]);
    const [row] = await rows();
    expect(row.consumed_reason).toBe('confirmed');
  });

  it('does not accept the same token twice', async () => {
    const { token } = await startLogin();
    await confirm(token);

    const second = await confirm(token);

    expect(second.statusCode).toBe(400);
    expect(authCookies(second)).toHaveLength(0);
  });

  it('lets only one of two parallel uses of a token in', async () => {
    const { token } = await startLogin();

    const responses = await Promise.all([confirm(token), confirm(token)]);

    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it('answers the neutral 400 for an unknown token', async () => {
    const response = await confirm('x'.repeat(43));

    expect(response.statusCode).toBe(400);
    expect(errorOf(response)).toEqual({
      code: 'LOGIN_CONFIRMATION_INVALID',
      message: 'Invalid or expired confirmation',
    });
  });

  it('refuses a token older than 10 minutes', async () => {
    const { token } = await startLogin();
    await ageLastSend(601);

    const response = await confirm(token);

    expect(response.statusCode).toBe(400);
    expect(authCookies(response)).toHaveLength(0);
  });

  it('refuses the right token if the user was blocked meanwhile, and the attempt stays open', async () => {
    const { token } = await startLogin();
    await dataSource.query(`UPDATE users SET status = 'blocked'`);

    const response = await confirm(token);

    expect(response.statusCode).toBe(400);
    expect(authCookies(response)).toHaveLength(0);
    const [row] = await rows();
    expect(row.consumed_at).toBeNull();
  });

  it('does not accept a link attempt on the code route', async () => {
    const { attemptId } = await startLogin();

    const response = await post('/auth/login/confirm/otp', {
      attemptId,
      code: '123456',
    });

    expect(response.statusCode).toBe(400);
    const [row] = await rows();
    expect(row.consumed_at).toBeNull();
  });

  it('after the pause a new login replaces the link: the old one stops working', async () => {
    const first = await startLogin();
    await ageLastSend(61);

    const second = await startLogin();

    expect(second.token).not.toBe(first.token);
    expect((await confirm(first.token)).statusCode).toBe(400);
    expect((await confirm(second.token)).statusCode).toBe(200);
  });

  it('answers 429 for a login within 60 s', async () => {
    await startLogin();

    const response = await login();

    expect(response.statusCode).toBe(429);
    expect(sentMails).toHaveLength(1);
  });

  describe('resend', () => {
    it('sends a new link by the attempt method and the old link stops working', async () => {
      const { attemptId, token: oldToken } = await startLogin();
      await ageLastSend(61);

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(202);
      expect(dataOf(response)).toMatchObject({
        method: 'magic_link',
        attemptId,
      });
      expect(sentMails).toHaveLength(2);
      expect(sentMails[1].text).not.toMatch(/Your code/);
      const newToken = lastToken();
      expect(newToken).not.toBe(oldToken);
      expect((await confirm(oldToken)).statusCode).toBe(400);
      expect((await confirm(newToken)).statusCode).toBe(200);
    });

    it('answers 429 before 60 s and sends nothing', async () => {
      const { attemptId } = await startLogin();

      const response = await resend(attemptId);

      expect(response.statusCode).toBe(429);
      expect(sentMails).toHaveLength(1);
    });
  });
});
