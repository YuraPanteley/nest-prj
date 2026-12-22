import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp } from './helpers/create-test-app';
import { dataOf } from './helpers/response';

const EMAIL = 'john@example.com';
const PASSWORD = 'Passw0rdX';

/** The one answer a client gets for every refused login. */
const NEUTRAL_LOGIN_401 = {
  error: {
    code: 'AUTH_INVALID_CREDENTIALS',
    message: 'Invalid email or password',
  },
  meta: { requestId: expect.any(String) as string },
};

/** The one answer a client gets for every refused token. */
const GENERAL_TOKEN_401 = {
  error: { code: 'AUTH_INVALID_TOKEN', message: 'Invalid or missing token' },
  meta: { requestId: expect.any(String) as string },
};

interface Cookie {
  value: string;
  /** Attribute names in lower case, e.g. `httponly`, `max-age`, `samesite`. */
  attributes: Map<string, string>;
}

/** `name=value; Attr; Attr=1` -> name, value and the attributes. */
function parseSetCookie(header: string): { name: string } & Cookie {
  const [pair, ...rest] = header.split(';').map((part) => part.trim());
  const [name, ...valueParts] = pair.split('=');
  const attributes = new Map(
    rest.map((attribute) => {
      const [key, ...value] = attribute.split('=');
      return [key.toLowerCase(), value.join('=')] as const;
    }),
  );
  return { name, value: valueParts.join('='), attributes };
}

/** The cookies of a response by name (empty when it sets none). */
function cookiesOf(response: { headers: Record<string, unknown> }) {
  const raw = response.headers['set-cookie'] as string[] | string | undefined;
  const headers = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return new Map(
    headers.map((header) => {
      const { name, ...cookie } = parseSetCookie(header);
      return [name, cookie as Cookie] as const;
    }),
  );
}

describe('Login, refresh and logout (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeAll(async () => {
    // The confirmation of login is off by default, which is what is tested.
    ({ app } = await createTestApp());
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
       SET confirmation_required = false, otp_enabled = true,
           magic_link_enabled = true`,
    );
    // The audit log is one JSON line per record, written through Nest's
    // Logger: watch it (and keep the test output quiet).
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ---- helpers -----------------------------------------------------------

  const post = (
    url: string,
    options: {
      body?: object;
      cookies?: Record<string, string>;
      headers?: Record<string, string>;
    } = {},
  ) =>
    app.inject({
      method: 'POST',
      url,
      payload: options.body,
      cookies: options.cookies,
      headers: options.headers,
    });
  const login = (
    body: object = { email: EMAIL, password: PASSWORD },
    headers?: Record<string, string>,
  ) => post('/auth/login', { body, headers });
  const refresh = (cookies?: Record<string, string>) =>
    post('/auth/refresh', { cookies });
  const logout = (cookies?: Record<string, string>) =>
    post('/auth/logout', { cookies });

  /** Registers an active user (confirmation is off) and returns its id. */
  async function createActiveUser(email = EMAIL): Promise<string> {
    const response = await post('/auth/register', {
      body: { email, password: PASSWORD },
    });
    expect(response.statusCode).toBe(201);
    return dataOf<{ id: string }>(response).id;
  }

  /** Registers a user that waits for its confirmation: status `pending`. */
  async function createPendingUser(email = EMAIL): Promise<void> {
    await dataSource.query(
      'UPDATE registration_settings SET confirmation_required = true',
    );
    const response = await post('/auth/register', {
      body: { email, password: PASSWORD },
    });
    expect(response.statusCode).toBe(202);
  }

  const setStatus = (status: string, email = EMAIL) =>
    dataSource.query('UPDATE users SET status = $1 WHERE email = $2', [
      status,
      email,
    ]);

  /** Logs in and returns both token values from the cookies. */
  async function loginTokens() {
    const response = await login();
    expect(response.statusCode).toBe(200);
    const cookies = cookiesOf(response);
    return {
      accessToken: cookies.get('access_token')!.value,
      refreshToken: cookies.get('refresh_token')!.value,
    };
  }

  /** Every audit record written so far (the JSON lines with an `event`). */
  function auditRecords(): Record<string, unknown>[] {
    const calls: unknown[][] = [
      ...(logSpy.mock.calls as unknown[][]),
      ...(warnSpy.mock.calls as unknown[][]),
    ];
    return calls.flatMap((call) => {
      try {
        const record: unknown = JSON.parse(String(call[0]));
        return typeof record === 'object' &&
          record !== null &&
          'event' in record
          ? [record as Record<string, unknown>]
          : [];
      } catch {
        return []; // not an audit line
      }
    });
  }

  const auditOf = (event: string) =>
    auditRecords().filter((record) => record.event === event);

  // ---- login -------------------------------------------------------------

  describe('POST /auth/login', () => {
    it('answers 200 with the account and sets both cookies, with no token in the body', async () => {
      const id = await createActiveUser();

      const response = await login();

      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toEqual({ id, email: EMAIL, status: 'active' });

      const cookies = cookiesOf(response);
      expect([...cookies.keys()].sort()).toEqual([
        'access_token',
        'refresh_token',
      ]);
      for (const name of ['access_token', 'refresh_token']) {
        const { value } = cookies.get(name)!;
        expect(value.split('.')).toHaveLength(3); // header.payload.signature
        expect(response.body).not.toContain(value);
      }
    });

    it('sets cookies that are HttpOnly, Secure, SameSite=Strict and host-only, with the lifetime of the token', async () => {
      await createActiveUser();

      const cookies = cookiesOf(await login());

      for (const [name, maxAge] of [
        ['access_token', '900'],
        ['refresh_token', '2592000'],
      ]) {
        const { attributes } = cookies.get(name)!;
        expect(attributes.has('httponly')).toBe(true);
        expect(attributes.has('secure')).toBe(true);
        expect(attributes.get('samesite')).toBe('Strict');
        expect(attributes.get('path')).toBe('/');
        expect(attributes.has('domain')).toBe(false);
        expect(attributes.get('max-age')).toBe(maxAge);
      }
    });

    it('accepts the email in any case and with surrounding spaces', async () => {
      await createActiveUser();

      const response = await login({
        email: '  JOHN@Example.COM ',
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({ email: EMAIL });
    });

    it('answers every request with an x-request-id, and keeps a safe one sent by the client', async () => {
      await createActiveUser();

      const own = await login(undefined, { 'x-request-id': 'my-request-1234' });
      const generated = await login();
      const unsafe = await login(undefined, {
        'x-request-id': 'has spaces and "quotes"',
      });

      expect(own.headers['x-request-id']).toBe('my-request-1234');
      expect(generated.headers['x-request-id']).toEqual(expect.any(String));
      // An id that could spoil the log is replaced by a fresh one.
      expect(unsafe.headers['x-request-id']).not.toBe(
        'has spaces and "quotes"',
      );
      expect(unsafe.headers['x-request-id']).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    });

    describe('every refusal is the same neutral 401, with no cookie', () => {
      it.each([
        [
          'a wrong password',
          async () => login({ email: EMAIL, password: 'WrongPassw0rd' }),
        ],
        [
          'an unknown email',
          async () =>
            login({ email: 'nobody@example.com', password: PASSWORD }),
        ],
        [
          'a pending account',
          async () => {
            await setStatus('pending');
            return login();
          },
        ],
        [
          'a blocked account',
          async () => {
            await setStatus('blocked');
            return login();
          },
        ],
        [
          'a deleting account',
          async () => {
            await setStatus('deleting');
            return login();
          },
        ],
        [
          'a deleted account',
          async () => {
            await setStatus('deleted');
            return login();
          },
        ],
      ])('for %s', async (_case, attempt) => {
        await createActiveUser();

        const response = await attempt();

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(NEUTRAL_LOGIN_401);
        expect(response.headers['set-cookie']).toBeUndefined();
      });

      it('also for an account that was registered but never confirmed', async () => {
        await createPendingUser();

        const response = await login();

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(NEUTRAL_LOGIN_401);
        expect(response.headers['set-cookie']).toBeUndefined();
      });
    });

    it('answers 400 for a body of the wrong shape, with no cookie', async () => {
      const cases = [
        {},
        { email: EMAIL },
        { password: PASSWORD },
        { email: 'nope', password: PASSWORD },
        { email: EMAIL, password: '' },
        { email: EMAIL, password: 'a'.repeat(73) },
        { email: EMAIL, password: PASSWORD, role: 'admin' },
      ];

      for (const body of cases) {
        const response = await login(body);
        expect(response.statusCode).toBe(400);
        expect(response.headers['set-cookie']).toBeUndefined();
      }
    });
  });

  // ---- refresh -----------------------------------------------------------

  describe('POST /auth/refresh', () => {
    it('answers 200 with the account and replaces both cookies', async () => {
      const id = await createActiveUser();
      const { refreshToken } = await loginTokens();

      const response = await refresh({ refresh_token: refreshToken });

      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toEqual({ id, email: EMAIL, status: 'active' });
      const cookies = cookiesOf(response);
      expect([...cookies.keys()].sort()).toEqual([
        'access_token',
        'refresh_token',
      ]);
      expect(cookies.get('access_token')!.attributes.get('max-age')).toBe(
        '900',
      );
      expect(cookies.get('refresh_token')!.attributes.get('max-age')).toBe(
        '2592000',
      );
      expect(cookies.get('refresh_token')!.attributes.has('httponly')).toBe(
        true,
      );
    });

    it('can be repeated with the refresh cookie it gave', async () => {
      await createActiveUser();
      const { refreshToken } = await loginTokens();
      const first = await refresh({ refresh_token: refreshToken });

      const second = await refresh({
        refresh_token: cookiesOf(first).get('refresh_token')!.value,
      });

      expect(second.statusCode).toBe(200);
    });

    it('ignores the access cookie: only the refresh cookie counts', async () => {
      await createActiveUser();
      const { accessToken, refreshToken } = await loginTokens();

      const response = await refresh({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      expect(response.statusCode).toBe(200);
    });

    describe('every refusal is the same general 401, with no cookie', () => {
      it.each([
        ['no cookie at all', async () => refresh()],
        [
          'only an access cookie',
          async () => refresh({ access_token: 'x.y.z' }),
        ],
        [
          'a cookie that is not a token',
          async () => refresh({ refresh_token: 'garbage' }),
        ],
        [
          'a refresh cookie signed by someone else',
          async () =>
            refresh({
              refresh_token: `${'a'.repeat(20)}.${'b'.repeat(20)}.${'c'.repeat(20)}`,
            }),
        ],
      ])('for %s', async (_case, attempt) => {
        await createActiveUser();

        const response = await attempt();

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(GENERAL_TOKEN_401);
        expect(response.headers['set-cookie']).toBeUndefined();
      });

      it('for the value of the ACCESS cookie sent as a refresh cookie', async () => {
        await createActiveUser();
        const { accessToken } = await loginTokens();

        const response = await refresh({ refresh_token: accessToken });

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(GENERAL_TOKEN_401);
        expect(response.headers['set-cookie']).toBeUndefined();
      });

      it.each(['pending', 'blocked', 'deleting', 'deleted'])(
        'for a good refresh cookie whose user became %s',
        async (status) => {
          await createActiveUser();
          const { refreshToken } = await loginTokens();
          await setStatus(status);

          const response = await refresh({ refresh_token: refreshToken });

          expect(response.statusCode).toBe(401);
          expect(response.json()).toEqual(GENERAL_TOKEN_401);
          expect(response.headers['set-cookie']).toBeUndefined();
        },
      );

      it('for a good refresh cookie whose user was removed', async () => {
        await createActiveUser();
        const { refreshToken } = await loginTokens();
        await dataSource.query('DELETE FROM users');

        const response = await refresh({ refresh_token: refreshToken });

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(GENERAL_TOKEN_401);
      });
    });

    it('works again for the same cookie once the user is active again', async () => {
      await createActiveUser();
      const { refreshToken } = await loginTokens();
      await setStatus('blocked');
      expect((await refresh({ refresh_token: refreshToken })).statusCode).toBe(
        401,
      );

      await setStatus('active');

      // Nothing about the token is stored: only the user's status decides.
      expect((await refresh({ refresh_token: refreshToken })).statusCode).toBe(
        200,
      );
    });
  });

  // ---- logout ------------------------------------------------------------

  describe('POST /auth/logout', () => {
    /** Both cookies are emptied, ended in the past and keep the same path. */
    function expectBothCleared(response: {
      headers: Record<string, unknown>;
    }): void {
      const cookies = cookiesOf(response);
      expect([...cookies.keys()].sort()).toEqual([
        'access_token',
        'refresh_token',
      ]);
      for (const { value, attributes } of cookies.values()) {
        expect(value).toBe('');
        expect(attributes.get('path')).toBe('/');
        expect(attributes.has('domain')).toBe(false);
        expect(new Date(attributes.get('expires')!).getTime()).toBeLessThan(
          Date.now(),
        );
      }
    }

    it('answers 204 and clears both cookies', async () => {
      await createActiveUser();
      const { accessToken, refreshToken } = await loginTokens();

      const response = await logout({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
      expectBothCleared(response);
    });

    it('works without any cookie, with cookies that are not tokens, and when repeated', async () => {
      const withoutCookies = await logout();
      const withGarbage = await logout({
        access_token: 'garbage',
        refresh_token: 'garbage',
      });
      const again = await logout();

      for (const response of [withoutCookies, withGarbage, again]) {
        expect(response.statusCode).toBe(204);
        expectBothCleared(response);
      }
    });

    it('does not end the refresh token on the server: nothing is stored', async () => {
      await createActiveUser();
      const { refreshToken } = await loginTokens();
      await logout({ refresh_token: refreshToken });

      // Logout only clears the cookies of the browser. A copy of the old
      // cookie still works until it expires or the user stops being active.
      const response = await refresh({ refresh_token: refreshToken });

      expect(response.statusCode).toBe(200);
    });

    it('writes no audit record: it asks nobody anything', async () => {
      await logout({ refresh_token: 'garbage' });

      expect(auditRecords()).toEqual([]);
    });
  });

  // ---- audit log ---------------------------------------------------------

  describe('the audit log of the three routes', () => {
    it('records a successful login with the user id and the request id', async () => {
      const id = await createActiveUser();

      const response = await login(undefined, {
        'x-request-id': 'audit-request-1',
      });

      expect(response.statusCode).toBe(200);
      expect(auditOf('login.succeeded')).toEqual([
        {
          ts: expect.any(String) as string,
          requestId: 'audit-request-1',
          event: 'login.succeeded',
          userId: id,
        },
      ]);
    });

    it('records a refused login of a known user by its id and the real reason', async () => {
      const id = await createActiveUser();

      await login({ email: EMAIL, password: 'WrongPassw0rd' });
      await setStatus('blocked');
      await login();

      const failed = auditOf('login.failed');
      expect(failed).toHaveLength(2);
      expect(failed[0]).toMatchObject({ userId: id, reason: 'wrong_password' });
      expect(failed[1]).toMatchObject({ userId: id, reason: 'not_active' });
      for (const record of failed) {
        expect(record).not.toHaveProperty('email');
        expect(record).not.toHaveProperty('emailHash');
        expect(record.requestId).toEqual(expect.any(String));
      }
    });

    it('records a refused login of an unknown email only by an irreversible id', async () => {
      await login({ email: 'Nobody@Example.com', password: PASSWORD });

      const [record] = auditOf('login.failed');
      expect(record).toMatchObject({ reason: 'unknown_user' });
      expect(record.emailHash).toMatch(/^[0-9a-f]{64}$/);
      expect(record).not.toHaveProperty('email');
      expect(record).not.toHaveProperty('userId');
    });

    it('gives the same email the same id, whatever its case, so attacks can be matched', async () => {
      await login({ email: 'nobody@example.com', password: PASSWORD });
      await login({ email: ' NOBODY@example.com', password: PASSWORD });
      await login({ email: 'other@example.com', password: PASSWORD });

      const [first, second, third] = auditOf('login.failed');
      expect(first.emailHash).toBe(second.emailHash);
      expect(first.emailHash).not.toBe(third.emailHash);
    });

    it.each([
      ['no cookie', undefined, 'missing'],
      [
        'a cookie that is not a token',
        { refresh_token: 'garbage' },
        'malformed',
      ],
    ])(
      'records a refresh with %s as jwt.rejected: %s',
      async (_case, cookies, reason) => {
        await refresh(cookies);

        expect(auditOf('jwt.rejected')).toEqual([
          expect.objectContaining({
            reason,
            requestId: expect.any(String) as string,
          }),
        ]);
      },
    );

    it('records the access cookie sent as a refresh cookie as a bad signature', async () => {
      await createActiveUser();
      const { accessToken } = await loginTokens();

      await refresh({ refresh_token: accessToken });

      expect(auditOf('jwt.rejected')).toEqual([
        expect.objectContaining({ reason: 'signature' }),
      ]);
    });

    it('records a good refresh cookie of a blocked user as user_inactive, with the user id', async () => {
      const id = await createActiveUser();
      const { refreshToken } = await loginTokens();
      await setStatus('blocked');

      await refresh({ refresh_token: refreshToken });

      expect(auditOf('jwt.rejected')).toEqual([
        expect.objectContaining({ reason: 'user_inactive', userId: id }),
      ]);
    });

    it('never writes the email, the password or a token into any record', async () => {
      await createActiveUser();
      const { accessToken, refreshToken } = await loginTokens();
      await login({ email: EMAIL, password: 'WrongPassw0rd' });
      await login({ email: 'nobody@example.com', password: PASSWORD });
      await refresh({ refresh_token: refreshToken });
      await refresh({ refresh_token: 'garbage' });
      await logout({ refresh_token: refreshToken });

      const lines = JSON.stringify(auditRecords());

      expect(lines).toContain('login.succeeded');
      expect(lines).not.toContain('john');
      expect(lines).not.toContain('nobody');
      expect(lines).not.toContain(PASSWORD);
      expect(lines).not.toContain('WrongPassw0rd');
      expect(lines).not.toContain(accessToken);
      expect(lines).not.toContain(refreshToken);
      expect(lines).not.toContain('garbage');
    });
  });

  // ---- API documentation -------------------------------------------------

  describe('Swagger document', () => {
    it('describes the three routes', async () => {
      const docs = await app.inject({ method: 'GET', url: '/docs-json' });

      expect(docs.statusCode).toBe(200);
      expect(
        Object.keys(docs.json<{ paths: Record<string, unknown> }>().paths),
      ).toEqual(
        expect.arrayContaining([
          '/auth/login',
          '/auth/refresh',
          '/auth/logout',
        ]),
      );
    });
  });
});
