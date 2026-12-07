import fastifyCookie from '@fastify/cookie';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';

import { configureApp } from '@/core/app/configure-app';
import { InvalidCredentialsException } from '@/modules/auth/exceptions/login.exceptions';
import { InvalidTokenException } from '@/modules/auth/exceptions/token.exceptions';
import { LoginService } from '@/modules/auth/services/login.service';
import { RefreshService } from '@/modules/auth/services/refresh.service';

import { SessionController } from '../session.controller';

/**
 * The real controller, validation and cookie plugin over real HTTP, with the
 * login service replaced: no database is needed. The whole flow with a
 * database is for the e2e tests.
 */
describe('SessionController', () => {
  let app: NestFastifyApplication;
  let loginService: { login: jest.Mock };
  let refreshService: { refresh: jest.Mock };

  /** What `RefreshService.refresh` gives for a good refresh token. */
  const refreshed = {
    user: { id: 'u1', email: 'john@example.com', status: 'active' },
    accessToken: 'new-access.jwt',
    refreshToken: 'new-refresh.jwt',
  };

  beforeAll(async () => {
    loginService = { login: jest.fn() };
    refreshService = { refresh: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [SessionController],
      providers: [
        { provide: LoginService, useValue: loginService },
        { provide: RefreshService, useValue: refreshService },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.register(fastifyCookie);
    configureApp(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    loginService.login.mockReset();
    refreshService.refresh.mockReset();
  });

  const post = (payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: payload as object,
    });

  const goodBody = { email: 'john@example.com', password: 'Passw0rdX' };

  describe('a successful login', () => {
    beforeEach(() => {
      loginService.login.mockResolvedValue({
        user: { id: 'u1', email: 'john@example.com', status: 'active' },
        accessToken: 'access.jwt',
        refreshToken: 'refresh.jwt',
      });
    });

    it('answers 200 with the account and without any token or hash', async () => {
      const response = await post(goodBody);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: 'u1',
        email: 'john@example.com',
        status: 'active',
      });
      expect(response.body).not.toContain('access.jwt');
      expect(response.body).not.toContain('refresh.jwt');
    });

    it('sets both cookies in this one response', async () => {
      const response = await post(goodBody);

      const cookies = response.headers['set-cookie'] as string[];
      expect(cookies).toHaveLength(2);
      expect(cookies).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^access_token=access\.jwt;.*HttpOnly/),
          expect.stringMatching(/^refresh_token=refresh\.jwt;.*HttpOnly/),
        ]),
      );
    });

    it('trims the email, and does not trim the password', async () => {
      await post({ email: '  john@example.com ', password: ' Passw0rdX ' });

      expect(loginService.login).toHaveBeenCalledWith(
        'john@example.com',
        ' Passw0rdX ',
      );
    });

    it('does not apply the password rules of registration', async () => {
      const response = await post({ email: 'john@example.com', password: 'x' });

      expect(response.statusCode).toBe(200);
      expect(loginService.login).toHaveBeenCalledWith('john@example.com', 'x');
    });
  });

  describe('a login that needs the email confirmation', () => {
    const required = {
      confirmationRequired: true,
      method: 'otp',
      attemptId: '6f1c1a52-8d0e-4c3b-9d3e-2f6f0c2a7b11',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    };

    it('answers 202 with the attempt data and sets no cookie', async () => {
      loginService.login.mockResolvedValue(required);

      const response = await post(goodBody);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual(required);
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('a refused login', () => {
    it('passes the neutral 401 on, with no cookie', async () => {
      loginService.login.mockRejectedValue(
        new InvalidCredentialsException({
          userId: 'u1',
          reason: 'wrong_password',
        }),
      );

      const response = await post(goodBody);

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        statusCode: 401,
        message: 'Invalid email or password',
        error: 'Unauthorized',
      });
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('a body of the wrong shape', () => {
    it.each([
      ['no body', undefined],
      ['no password', { email: 'john@example.com' }],
      ['an empty password', { email: 'john@example.com', password: '' }],
      [
        'a password that is not text',
        { email: 'john@example.com', password: 5 },
      ],
      [
        'a password over 72 bytes',
        { email: 'john@example.com', password: 'a'.repeat(73) },
      ],
      ['no email', { password: 'Passw0rdX' }],
      ['an email that is not one', { email: 'john', password: 'Passw0rdX' }],
      [
        'an email over 254 characters',
        { email: `${'a'.repeat(250)}@example.com`, password: 'Passw0rdX' },
      ],
      ['a field that is not allowed', { ...goodBody, role: 'admin' }],
    ])('answers 400 for %s, without login or cookies', async (_case, body) => {
      const response = await post(body);

      expect(response.statusCode).toBe(400);
      expect(loginService.login).not.toHaveBeenCalled();
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('POST /auth/refresh', () => {
    const refresh = (cookies?: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/auth/refresh', cookies });

    it('hands the refresh cookie to the service, and only that one', async () => {
      refreshService.refresh.mockResolvedValue(refreshed);

      await refresh({
        access_token: 'a.jwt',
        refresh_token: 'old-refresh.jwt',
      });

      expect(refreshService.refresh).toHaveBeenCalledWith('old-refresh.jwt');
    });

    it('answers 200 with the account, replaces both cookies and shows no token', async () => {
      refreshService.refresh.mockResolvedValue(refreshed);

      const response = await refresh({ refresh_token: 'old-refresh.jwt' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: 'u1',
        email: 'john@example.com',
        status: 'active',
      });
      expect(response.body).not.toContain('new-refresh.jwt');
      const cookies = response.headers['set-cookie'] as string[];
      expect(cookies).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^access_token=new-access\.jwt;.*HttpOnly/),
          expect.stringMatching(/^refresh_token=new-refresh\.jwt;.*HttpOnly/),
        ]),
      );
    });

    it('calls the service with nothing when there is no refresh cookie', async () => {
      refreshService.refresh.mockRejectedValue(
        new InvalidTokenException('missing'),
      );

      await refresh();

      expect(refreshService.refresh).toHaveBeenCalledWith(undefined);
    });

    it('passes the general 401 on, with no cookie', async () => {
      refreshService.refresh.mockRejectedValue(
        new InvalidTokenException('expired'),
      );

      const response = await refresh({ refresh_token: 'old-refresh.jwt' });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        statusCode: 401,
        message: 'Invalid or missing token',
        error: 'Unauthorized',
      });
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('POST /auth/logout', () => {
    const logout = (cookies?: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/auth/logout', cookies });

    it('answers 204 and clears both cookies', async () => {
      const response = await logout({
        access_token: 'a.jwt',
        refresh_token: 'r.jwt',
      });

      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
      const cookies = response.headers['set-cookie'] as string[];
      expect(cookies).toHaveLength(2);
      expect(cookies).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^access_token=;/),
          expect.stringMatching(/^refresh_token=;/),
        ]),
      );
    });

    it('works without any cookie', async () => {
      const response = await logout();

      expect(response.statusCode).toBe(204);
      expect(response.headers['set-cookie']).toHaveLength(2);
    });

    it('works with cookies that are not valid tokens, and when repeated', async () => {
      const cookies = { access_token: 'garbage', refresh_token: 'garbage' };

      const first = await logout(cookies);
      const second = await logout(cookies);

      expect(first.statusCode).toBe(204);
      expect(second.statusCode).toBe(204);
    });

    it('asks nothing of the services: nobody has to be signed in', async () => {
      await logout({ refresh_token: 'r.jwt' });

      expect(loginService.login).not.toHaveBeenCalled();
      expect(refreshService.refresh).not.toHaveBeenCalled();
    });
  });
});
