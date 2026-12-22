import fastifyCookie from '@fastify/cookie';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';

import { configureApp } from '@/core/app/configure-app';
import {
  InvalidLoginConfirmationException,
  LoginCooldownException,
  LoginResendUnknownException,
} from '@/modules/auth/exceptions/login-confirmation.exceptions';
import { LoginConfirmationService } from '@/modules/auth/services/login-confirmation.service';

import { LoginConfirmationController } from '../login-confirmation.controller';

/**
 * The real controller, validation and cookie plugin over real HTTP, with the
 * confirmation service replaced: no database is needed.
 */
describe('LoginConfirmationController', () => {
  let app: NestFastifyApplication;
  let confirmation: {
    confirmByOtp: jest.Mock;
    confirmByMagicLink: jest.Mock;
    resend: jest.Mock;
  };

  const attemptId = '6f1c1a52-8d0e-4c3b-9d3e-2f6f0c2a7b11';
  const loggedIn = {
    user: { id: 'u1', email: 'john@example.com', status: 'active' },
    accessToken: 'access.jwt',
    refreshToken: 'refresh.jwt',
  };

  beforeAll(async () => {
    confirmation = {
      confirmByOtp: jest.fn(),
      confirmByMagicLink: jest.fn(),
      resend: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [LoginConfirmationController],
      providers: [
        { provide: LoginConfirmationService, useValue: confirmation },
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
    confirmation.confirmByOtp.mockReset();
    confirmation.confirmByMagicLink.mockReset();
    confirmation.resend.mockReset();
  });

  const post = (url: string, payload?: unknown) =>
    app.inject({ method: 'POST', url, payload: payload as object });

  describe('POST /auth/login/confirm/otp', () => {
    it('answers 200 with the account and both cookies, and shows no token', async () => {
      confirmation.confirmByOtp.mockResolvedValue(loggedIn);

      const response = await post('/auth/login/confirm/otp', {
        attemptId,
        code: '123456',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: 'u1',
        email: 'john@example.com',
        status: 'active',
      });
      expect(response.body).not.toContain('access.jwt');
      expect(response.body).not.toContain('refresh.jwt');
      expect(response.headers['set-cookie'] as string[]).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^access_token=access\.jwt;.*HttpOnly/),
          expect.stringMatching(/^refresh_token=refresh\.jwt;.*HttpOnly/),
        ]),
      );
      expect(confirmation.confirmByOtp).toHaveBeenCalledWith(
        attemptId,
        '123456',
      );
    });

    it('passes the neutral 400 on, with no cookie', async () => {
      confirmation.confirmByOtp.mockRejectedValue(
        new InvalidLoginConfirmationException('otp', attemptId),
      );

      const response = await post('/auth/login/confirm/otp', {
        attemptId,
        code: '000000',
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        statusCode: 400,
        message: 'Invalid or expired confirmation',
        error: 'Bad Request',
      });
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it.each([
      ['no body', undefined],
      ['no code', { attemptId }],
      ['no attempt', { code: '123456' }],
      ['an attempt that is not a uuid', { attemptId: 'x', code: '123456' }],
      ['a code of 5 digits', { attemptId, code: '12345' }],
      ['a code with letters', { attemptId, code: '12345a' }],
      ['a code that is a number', { attemptId, code: 123456 }],
      ['a field that is not allowed', { attemptId, code: '123456', a: 1 }],
    ])('answers 400 for %s, without calling the service', async (_n, body) => {
      const response = await post('/auth/login/confirm/otp', body);

      expect(response.statusCode).toBe(400);
      expect(confirmation.confirmByOtp).not.toHaveBeenCalled();
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('POST /auth/login/confirm/magic-link', () => {
    it('answers 200 with the account and both cookies, the token is in the body', async () => {
      confirmation.confirmByMagicLink.mockResolvedValue(loggedIn);

      const response = await post('/auth/login/confirm/magic-link', {
        token: 'tok-abc',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: 'u1',
        email: 'john@example.com',
        status: 'active',
      });
      expect(response.headers['set-cookie']).toHaveLength(2);
      expect(confirmation.confirmByMagicLink).toHaveBeenCalledWith('tok-abc');
    });

    it('passes the neutral 400 on, with no cookie', async () => {
      confirmation.confirmByMagicLink.mockRejectedValue(
        new InvalidLoginConfirmationException('magic_link'),
      );

      const response = await post('/auth/login/confirm/magic-link', {
        token: 'nope',
      });

      expect(response.statusCode).toBe(400);
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it.each([
      ['no body', undefined],
      ['an empty token', { token: '' }],
      ['a token that is not text', { token: 5 }],
      ['a token over 256 characters', { token: 'a'.repeat(257) }],
      ['a field that is not allowed', { token: 'a', x: 1 }],
    ])('answers 400 for %s, without calling the service', async (_n, body) => {
      const response = await post('/auth/login/confirm/magic-link', body);

      expect(response.statusCode).toBe(400);
      expect(confirmation.confirmByMagicLink).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/login/resend', () => {
    it('answers 202 with the new attempt data and sets no cookie', async () => {
      const required = {
        confirmationRequired: true,
        method: 'otp',
        attemptId,
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      };
      confirmation.resend.mockResolvedValue(required);

      const response = await post('/auth/login/resend', { attemptId });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual(required);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(confirmation.resend).toHaveBeenCalledWith(attemptId);
    });

    it('answers 429 with the seconds left when it is too early', async () => {
      confirmation.resend.mockRejectedValue(
        new LoginCooldownException('u1', 42),
      );

      const response = await post('/auth/login/resend', { attemptId });

      expect(response.statusCode).toBe(429);
      // No global filter in this test app: Nest's default body. The final
      // format (error.details.retryAfterSeconds) is checked in the e2e tests.
      expect(response.json()).toMatchObject({
        statusCode: 429,
        message: expect.stringContaining('42') as string,
      });
    });

    it('passes the neutral 400 on for an unknown attempt', async () => {
      confirmation.resend.mockRejectedValue(
        new LoginResendUnknownException(attemptId),
      );

      const response = await post('/auth/login/resend', { attemptId });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        message: 'Invalid or expired confirmation',
      });
    });

    it.each([
      ['no body', undefined],
      ['an attempt that is not a uuid', { attemptId: 'x' }],
      ['no attempt', {}],
      ['an email instead', { email: 'john@example.com' }],
    ])('answers 400 for %s, without calling the service', async (_n, body) => {
      const response = await post('/auth/login/resend', body);

      expect(response.statusCode).toBe(400);
      expect(confirmation.resend).not.toHaveBeenCalled();
    });
  });
});
