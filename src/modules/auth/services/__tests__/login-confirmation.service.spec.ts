import { ServiceUnavailableException } from '@nestjs/common';

import { AuditRecord } from '@/core/audit/audit-events';
import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { MailService } from '@/core/mail/mail.service';
import { UserStatus } from '@/modules/users/user.entity';
import { PublicUser, UsersService } from '@/modules/users/users.service';
import { LoginChallengeConsumedReason } from '../../entities/login-challenge.entity';
import { InvalidCredentialsException } from '../../exceptions/login.exceptions';
import {
  InvalidLoginConfirmationException,
  LoginAttemptsExhaustedException,
  LoginCooldownException,
  LoginResendTooEarlyException,
  LoginResendUnknownException,
} from '../../exceptions/login-confirmation.exceptions';
import { LoginChallengeRepository } from '../../repositories/login-challenge.repository';
import { LoginChallengeSecretsService } from '../login-challenge-secrets.service';
import { LoginConfirmationService } from '../login-confirmation.service';
import { TokenService } from '../token.service';

// @Transactional() needs a real database connection. In a unit test it is
// replaced with a decorator that does nothing, so the method runs as is.
jest.mock('typeorm-transactional', () => ({
  Transactional: () => () => undefined,
}));

// What the password check gives: the account without its hash.
const user = {
  id: 'u1',
  email: 'john@example.com',
  status: UserStatus.Active,
} as PublicUser;

describe('LoginConfirmationService', () => {
  let service: LoginConfirmationService;

  let usersService: { findById: jest.Mock };
  let tokens: { signAccessToken: jest.Mock; signRefreshToken: jest.Mock };
  let secrets: {
    generateCode: jest.Mock;
    generateToken: jest.Mock;
    hashCode: jest.Mock;
    hashToken: jest.Mock;
  };
  let challenges: {
    findById: jest.Mock;
    findOpenAgeSeconds: jest.Mock;
    lockUserStatus: jest.Mock;
    lockOpenByUserId: jest.Mock;
    lockOpenById: jest.Mock;
    supersede: jest.Mock;
    create: jest.Mock;
    reissue: jest.Mock;
    verifyCode: jest.Mock;
    consumeByTokenHash: jest.Mock;
  };
  let mail: { send: jest.Mock };
  let audit: { log: jest.Mock };
  let settings: Record<string, unknown>;

  /** Names of the calls of the fakes, in the order they really happened. */
  function callOrder(): string[] {
    const all: Record<string, jest.Mock> = { 'mail.send': mail.send };
    for (const [name, mock] of Object.entries(challenges)) {
      all[`challenges.${name}`] = mock;
    }
    return Object.entries(all)
      .flatMap(([name, mock]) =>
        mock.mock.invocationCallOrder.map((at) => ({ name, at })),
      )
      .sort((a, b) => a.at - b.at)
      .map((call) => call.name);
  }

  beforeEach(() => {
    settings = {
      LOGIN_EMAIL_CONFIRMATION_METHOD: 'otp',
      PUBLIC_APP_URL: 'http://app.test/',
    };
    usersService = { findById: jest.fn().mockResolvedValue(user) };
    tokens = {
      signAccessToken: jest.fn().mockResolvedValue('access.jwt'),
      signRefreshToken: jest.fn().mockResolvedValue('refresh.jwt'),
    };
    secrets = {
      generateCode: jest.fn().mockReturnValue('123456'),
      generateToken: jest.fn().mockReturnValue('tok-abc'),
      hashCode: jest.fn().mockReturnValue('code-hash'),
      hashToken: jest.fn().mockReturnValue('token-hash'),
    };
    challenges = {
      findById: jest.fn(),
      findOpenAgeSeconds: jest.fn().mockResolvedValue(null),
      lockUserStatus: jest.fn().mockResolvedValue('active'),
      lockOpenByUserId: jest.fn().mockResolvedValue(null),
      lockOpenById: jest.fn(),
      supersede: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockResolvedValue('attempt-1'),
      reissue: jest.fn().mockResolvedValue(undefined),
      verifyCode: jest.fn(),
      consumeByTokenHash: jest.fn(),
    };
    mail = { send: jest.fn().mockResolvedValue(undefined) };
    audit = { log: jest.fn() };

    service = new LoginConfirmationService(
      usersService as unknown as UsersService,
      tokens as unknown as TokenService,
      secrets as unknown as LoginChallengeSecretsService,
      challenges as unknown as LoginChallengeRepository,
      mail as unknown as MailService,
      { get: (key: string) => settings[key] } as unknown as ConfigService,
      audit as unknown as AuditLogService,
    );
  });

  /** The audit record of the refusal; fails the test if nothing was thrown. */
  async function refusalOf(promise: Promise<unknown>): Promise<unknown> {
    return promise.then(
      () => {
        throw new Error('expected a refusal');
      },
      (e: unknown) => e,
    );
  }

  describe('start (the password was right)', () => {
    it('saves only hashes, sends the code by email and answers ConfirmationRequired', async () => {
      const result = await service.start(user);

      expect(result).toEqual({
        confirmationRequired: true,
        method: 'otp',
        attemptId: 'attempt-1',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(secrets.hashCode).toHaveBeenCalledWith('u1', '123456');
      expect(challenges.create).toHaveBeenCalledWith({
        userId: 'u1',
        method: 'otp',
        codeHash: 'code-hash',
        tokenHash: null,
      });
      expect(mail.send).toHaveBeenCalledTimes(1);
      const sent = mail.send.mock.calls[0] as [{ to: string; text: string }];
      expect(sent[0].to).toBe('john@example.com');
      expect(sent[0].text).toContain('123456');
    });

    it('makes no token and no cookie material at this step', async () => {
      await service.start(user);

      expect(tokens.signAccessToken).not.toHaveBeenCalled();
      expect(tokens.signRefreshToken).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalledWith(
        'login.succeeded',
        expect.anything(),
      );
    });

    it('uses the method of the SERVER setting: a link for magic_link', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_METHOD = 'magic_link';

      const result = await service.start(user);

      expect(result.method).toBe('magic_link');
      expect(secrets.generateCode).not.toHaveBeenCalled();
      expect(challenges.create).toHaveBeenCalledWith({
        userId: 'u1',
        method: 'magic_link',
        codeHash: null,
        tokenHash: 'token-hash',
      });
      const sent = mail.send.mock.calls[0] as [{ text: string }];
      expect(sent[0].text).toContain(
        'http://app.test/login/confirm?token=tok-abc',
      );
      expect(sent[0].text).not.toContain('123456');
    });

    it('commits the attempt before the email is sent', async () => {
      await service.start(user);

      expect(callOrder().indexOf('challenges.create')).toBeLessThan(
        callOrder().indexOf('mail.send'),
      );
    });

    it('writes the audit record without any secret', async () => {
      await service.start(user);

      expect(audit.log).toHaveBeenCalledWith('login.challenge_sent', {
        userId: 'u1',
        attemptId: 'attempt-1',
        email: 'john@example.com',
        method: 'otp',
        source: 'login',
      });
      expect(JSON.stringify(audit.log.mock.calls)).not.toMatch(
        /123456|tok-abc|code-hash/,
      );
    });

    describe('the 60 s pause', () => {
      it('answers 429 with the seconds left and creates and sends nothing', async () => {
        challenges.findOpenAgeSeconds.mockResolvedValue(20.4);

        const error = await refusalOf(service.start(user));

        expect(error).toBeInstanceOf(LoginCooldownException);
        const exception = error as LoginCooldownException;
        expect(exception.getStatus()).toBe(429);
        expect(exception.getResponse()).toMatchObject({
          retryAfterSeconds: 40,
        });
        expect(challenges.lockUserStatus).not.toHaveBeenCalled();
        expect(challenges.create).not.toHaveBeenCalled();
        expect(challenges.supersede).not.toHaveBeenCalled();
        expect(mail.send).not.toHaveBeenCalled();
      });

      it('never says 0 seconds', async () => {
        challenges.findOpenAgeSeconds.mockResolvedValue(59.99);

        const error = (await refusalOf(
          service.start(user),
        )) as LoginCooldownException;

        expect(error.getResponse()).toMatchObject({ retryAfterSeconds: 1 });
      });

      it('describes itself for the audit log, with the user and no secret', async () => {
        challenges.findOpenAgeSeconds.mockResolvedValue(10);

        const error = (await refusalOf(
          service.start(user),
        )) as LoginCooldownException;

        expect(error.toAuditRecord()).toEqual<AuditRecord>({
          event: 'login.challenge_rejected',
          data: { userId: 'u1', reason: 'cooldown' },
        });
      });

      it('lets a login through exactly at 60 s', async () => {
        challenges.findOpenAgeSeconds.mockResolvedValue(60);
        challenges.lockOpenByUserId.mockResolvedValue({
          id: 'old',
          userId: 'u1',
          method: 'otp',
          ageSeconds: 60,
        });

        await service.start(user);

        expect(challenges.create).toHaveBeenCalled();
      });

      it('checks again under the lock: a parallel login that was faster wins', async () => {
        // The quick look saw nothing, but another login got in meanwhile.
        challenges.findOpenAgeSeconds.mockResolvedValue(null);
        challenges.lockOpenByUserId.mockResolvedValue({
          id: 'fresh',
          userId: 'u1',
          method: 'otp',
          ageSeconds: 3,
        });

        await expect(service.start(user)).rejects.toBeInstanceOf(
          LoginCooldownException,
        );

        expect(challenges.supersede).not.toHaveBeenCalled();
        expect(challenges.create).not.toHaveBeenCalled();
        expect(mail.send).not.toHaveBeenCalled();
      });
    });

    describe('after the pause', () => {
      beforeEach(() => {
        challenges.findOpenAgeSeconds.mockResolvedValue(75);
        challenges.lockOpenByUserId.mockResolvedValue({
          id: 'old',
          userId: 'u1',
          method: 'otp',
          ageSeconds: 75,
        });
      });

      it('takes the locks in order (user, then attempt), closes the old attempt and creates the new one', async () => {
        await service.start(user);

        expect(callOrder()).toEqual([
          'challenges.findOpenAgeSeconds',
          'challenges.lockUserStatus',
          'challenges.lockOpenByUserId',
          'challenges.supersede',
          'challenges.create',
          'mail.send',
        ]);
        expect(challenges.supersede).toHaveBeenCalledWith('old');
      });

      it('creates the new attempt with the method of the server, not of the old one', async () => {
        settings.LOGIN_EMAIL_CONFIRMATION_METHOD = 'magic_link';

        const result = await service.start(user);

        expect(result.method).toBe('magic_link');
        expect(challenges.create).toHaveBeenCalledWith(
          expect.objectContaining({ method: 'magic_link' }),
        );
      });
    });

    describe('when the status changed after the password check', () => {
      it.each(['blocked', 'deleting', 'deleted', 'pending', null])(
        'answers the neutral 401 and sends no email, for the status %j',
        async (status) => {
          challenges.lockUserStatus.mockResolvedValue(status);

          const error = await refusalOf(service.start(user));

          expect(error).toBeInstanceOf(InvalidCredentialsException);
          expect(
            (error as InvalidCredentialsException).toAuditRecord(),
          ).toEqual<AuditRecord>({
            event: 'login.failed',
            data: { userId: 'u1', reason: 'not_active' },
          });
          expect(challenges.lockOpenByUserId).not.toHaveBeenCalled();
          expect(challenges.create).not.toHaveBeenCalled();
          expect(mail.send).not.toHaveBeenCalled();
        },
      );
    });

    describe('when the email cannot be sent', () => {
      beforeEach(() => {
        mail.send.mockRejectedValue(new Error('smtp down'));
      });

      it('answers 503 and keeps the attempt (it was committed first)', async () => {
        await expect(service.start(user)).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );

        expect(challenges.create).toHaveBeenCalledTimes(1);
        // Nothing removes or closes the attempt.
        expect(challenges.supersede).not.toHaveBeenCalled();
      });

      it('records the failure with no secret', async () => {
        await service.start(user).catch(() => undefined);

        expect(audit.log).toHaveBeenCalledWith('login.challenge_email_failed', {
          userId: 'u1',
          attemptId: 'attempt-1',
          email: 'john@example.com',
          method: 'otp',
          source: 'login',
        });
        expect(audit.log).not.toHaveBeenCalledWith(
          'login.challenge_sent',
          expect.anything(),
        );
      });
    });
  });

  describe('confirmByOtp', () => {
    const open = {
      id: 'a1',
      userId: 'u1',
      consumedAt: null,
      consumedReason: null,
    };

    beforeEach(() => {
      challenges.findById.mockResolvedValue(open);
      challenges.verifyCode.mockResolvedValue(true);
    });

    it('gives both tokens and the user for a right code', async () => {
      const result = await service.confirmByOtp('a1', '123456');

      expect(result).toEqual({
        user,
        accessToken: 'access.jwt',
        refreshToken: 'refresh.jwt',
      });
      expect(tokens.signAccessToken).toHaveBeenCalledWith('u1');
      expect(tokens.signRefreshToken).toHaveBeenCalledWith('u1');
    });

    it('checks the code bound to the attempt user, with the 10 minute life and 5 tries', async () => {
      await service.confirmByOtp('a1', '123456');

      expect(secrets.hashCode).toHaveBeenCalledWith('u1', '123456');
      expect(challenges.verifyCode).toHaveBeenCalledWith({
        challengeId: 'a1',
        codeHash: 'code-hash',
        ttlMinutes: 10,
        maxAttempts: 5,
      });
    });

    it('records the confirmation and the success, after the tokens exist', async () => {
      await service.confirmByOtp('a1', '123456');

      expect(audit.log).toHaveBeenCalledWith('login.confirmed', {
        userId: 'u1',
        method: 'otp',
        attemptId: 'a1',
      });
      expect(audit.log).toHaveBeenCalledWith('login.succeeded', {
        userId: 'u1',
      });
    });

    it('does not record a success when a token cannot be made', async () => {
      tokens.signRefreshToken.mockRejectedValue(new Error('no key'));

      await expect(service.confirmByOtp('a1', '123456')).rejects.toThrow(
        'no key',
      );

      expect(audit.log).not.toHaveBeenCalled();
    });

    it('answers the one neutral error for a wrong code, and makes no token', async () => {
      challenges.verifyCode.mockResolvedValue(false);

      const error = await refusalOf(service.confirmByOtp('a1', '000000'));

      expect(error).toBeInstanceOf(InvalidLoginConfirmationException);
      expect((error as InvalidLoginConfirmationException).getStatus()).toBe(
        400,
      );
      expect(
        (error as InvalidLoginConfirmationException).toAuditRecord(),
      ).toEqual<AuditRecord>({
        event: 'login.confirmation_failed',
        data: {
          method: 'otp',
          reason: 'invalid_or_expired',
          attemptId: 'a1',
        },
      });
      expect(tokens.signAccessToken).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it.each([
      ['an unknown attempt', null],
      [
        'a used attempt',
        { ...open, consumedAt: new Date(), consumedReason: 'confirmed' },
      ],
      [
        'a replaced attempt',
        {
          ...open,
          consumedAt: new Date(),
          consumedReason: LoginChallengeConsumedReason.Superseded,
        },
      ],
    ])(
      'answers the same neutral error for %s, without counting',
      async (_n, row) => {
        challenges.findById.mockResolvedValue(row);

        await expect(
          service.confirmByOtp('a1', '123456'),
        ).rejects.toBeInstanceOf(InvalidLoginConfirmationException);

        expect(challenges.verifyCode).not.toHaveBeenCalled();
      },
    );

    it('answers the same neutral error for an expired or code-less attempt (the database says null)', async () => {
      challenges.verifyCode.mockResolvedValue(null);

      await expect(service.confirmByOtp('a1', '123456')).rejects.toBeInstanceOf(
        InvalidLoginConfirmationException,
      );

      expect(tokens.signAccessToken).not.toHaveBeenCalled();
    });

    it('answers 429 once the 5 tries are used up', async () => {
      challenges.findById.mockResolvedValue({
        ...open,
        consumedAt: new Date(),
        consumedReason: LoginChallengeConsumedReason.AttemptsExhausted,
      });

      const error = await refusalOf(service.confirmByOtp('a1', '123456'));

      expect(error).toBeInstanceOf(LoginAttemptsExhaustedException);
      expect((error as LoginAttemptsExhaustedException).getStatus()).toBe(429);
      expect(
        (error as LoginAttemptsExhaustedException).toAuditRecord(),
      ).toEqual<AuditRecord>({
        event: 'login.confirmation_failed',
        data: { method: 'otp', reason: 'attempts_exhausted', attemptId: 'a1' },
      });
      expect(challenges.verifyCode).not.toHaveBeenCalled();
    });

    it.each([UserStatus.Blocked, UserStatus.Deleting, UserStatus.Deleted])(
      'refuses with the neutral error and no token when the user is now %s',
      async (status) => {
        usersService.findById.mockResolvedValue({ ...user, status });

        await expect(
          service.confirmByOtp('a1', '123456'),
        ).rejects.toBeInstanceOf(InvalidLoginConfirmationException);

        expect(tokens.signAccessToken).not.toHaveBeenCalled();
        expect(tokens.signRefreshToken).not.toHaveBeenCalled();
      },
    );

    it('refuses when the user does not exist any more', async () => {
      usersService.findById.mockResolvedValue(null);

      await expect(service.confirmByOtp('a1', '123456')).rejects.toBeInstanceOf(
        InvalidLoginConfirmationException,
      );
    });
  });

  describe('confirmByMagicLink', () => {
    beforeEach(() => {
      challenges.consumeByTokenHash.mockResolvedValue('u1');
    });

    it('gives both tokens for a good link, looked up by the HMAC of the token', async () => {
      const result = await service.confirmByMagicLink('tok-abc');

      expect(secrets.hashToken).toHaveBeenCalledWith('tok-abc');
      expect(challenges.consumeByTokenHash).toHaveBeenCalledWith(
        'token-hash',
        10,
      );
      expect(result).toEqual({
        user,
        accessToken: 'access.jwt',
        refreshToken: 'refresh.jwt',
      });
      expect(audit.log).toHaveBeenCalledWith('login.confirmed', {
        userId: 'u1',
        method: 'magic_link',
        attemptId: undefined,
      });
    });

    it('answers the one neutral error for an unknown, used, replaced or expired link', async () => {
      challenges.consumeByTokenHash.mockResolvedValue(null);

      const error = await refusalOf(service.confirmByMagicLink('nope'));

      expect(error).toBeInstanceOf(InvalidLoginConfirmationException);
      expect(
        (error as InvalidLoginConfirmationException).toAuditRecord(),
      ).toEqual<AuditRecord>({
        event: 'login.confirmation_failed',
        data: {
          method: 'magic_link',
          reason: 'invalid_or_expired',
          attemptId: undefined,
        },
      });
      expect(tokens.signAccessToken).not.toHaveBeenCalled();
    });

    it.each([UserStatus.Blocked, UserStatus.Deleted, UserStatus.Pending])(
      'refuses with the neutral error and no token when the user is now %s',
      async (status) => {
        usersService.findById.mockResolvedValue({ ...user, status });

        await expect(
          service.confirmByMagicLink('tok-abc'),
        ).rejects.toBeInstanceOf(InvalidLoginConfirmationException);

        expect(tokens.signAccessToken).not.toHaveBeenCalled();
      },
    );
  });

  describe('resend', () => {
    const locked = (over: Record<string, unknown> = {}) => ({
      id: 'a1',
      userId: 'u1',
      method: 'otp',
      ageSeconds: 90,
      ...over,
    });

    beforeEach(() => {
      challenges.findById.mockResolvedValue({
        id: 'a1',
        userId: 'u1',
        consumedAt: null,
      });
      challenges.lockOpenById.mockResolvedValue(locked());
    });

    it('replaces the secret of the SAME attempt and sends it by email', async () => {
      const result = await service.resend('a1');

      expect(result).toEqual({
        confirmationRequired: true,
        method: 'otp',
        attemptId: 'a1',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(challenges.reissue).toHaveBeenCalledWith('a1', {
        codeHash: 'code-hash',
        tokenHash: null,
      });
      // The old secret is gone with reissue; nothing new is created.
      expect(challenges.create).not.toHaveBeenCalled();
      const sent = mail.send.mock.calls[0] as [{ text: string }];
      expect(sent[0].text).toContain('123456');
    });

    it('uses the method of the attempt, even if the server setting changed since', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_METHOD = 'magic_link';

      const result = await service.resend('a1');

      expect(result.method).toBe('otp');
      expect(secrets.generateToken).not.toHaveBeenCalled();
    });

    it('sends a link for an attempt made with magic_link', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_METHOD = 'otp';
      challenges.lockOpenById.mockResolvedValue(
        locked({ method: 'magic_link' }),
      );

      const result = await service.resend('a1');

      expect(result.method).toBe('magic_link');
      expect(challenges.reissue).toHaveBeenCalledWith('a1', {
        codeHash: null,
        tokenHash: 'token-hash',
      });
      const sent = mail.send.mock.calls[0] as [{ text: string }];
      expect(sent[0].text).toContain('tok-abc');
    });

    it('takes the locks in the same order as start: user, then attempt', async () => {
      await service.resend('a1');

      expect(callOrder()).toEqual([
        'challenges.findById',
        'challenges.lockUserStatus',
        'challenges.lockOpenById',
        'challenges.reissue',
        'mail.send',
      ]);
    });

    it('commits the new secret before the email is sent', async () => {
      await service.resend('a1');

      expect(callOrder().indexOf('challenges.reissue')).toBeLessThan(
        callOrder().indexOf('mail.send'),
      );
    });

    it('records the email in the audit log with source resend and no secret', async () => {
      await service.resend('a1');

      expect(audit.log).toHaveBeenCalledWith('login.challenge_sent', {
        userId: 'u1',
        attemptId: 'a1',
        email: 'john@example.com',
        method: 'otp',
        source: 'resend',
      });
      expect(JSON.stringify(audit.log.mock.calls)).not.toMatch(
        /123456|tok-abc|code-hash/,
      );
    });

    it('answers 429 with the seconds left before 60 s, and changes nothing', async () => {
      challenges.lockOpenById.mockResolvedValue(locked({ ageSeconds: 45 }));

      const error = await refusalOf(service.resend('a1'));

      expect(error).toBeInstanceOf(LoginResendTooEarlyException);
      const exception = error as LoginResendTooEarlyException;
      expect(exception.getStatus()).toBe(429);
      expect(exception.getResponse()).toMatchObject({ retryAfterSeconds: 15 });
      expect(exception.toAuditRecord()).toEqual<AuditRecord>({
        event: 'login.resend_rejected',
        data: { attemptId: 'a1', reason: 'cooldown' },
      });
      expect(challenges.reissue).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it.each([
      ['an unknown attempt', null],
      ['a closed attempt', { id: 'a1', userId: 'u1', consumedAt: new Date() }],
    ])('answers the neutral 400 for %s', async (_n, row) => {
      challenges.findById.mockResolvedValue(row);

      const error = await refusalOf(service.resend('a1'));

      expect(error).toBeInstanceOf(LoginResendUnknownException);
      expect(
        (error as LoginResendUnknownException).toAuditRecord(),
      ).toEqual<AuditRecord>({
        event: 'login.resend_rejected',
        data: { attemptId: 'a1', reason: 'unknown_or_closed' },
      });
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('answers the neutral 400 when the attempt was closed while waiting for the lock', async () => {
      challenges.lockOpenById.mockResolvedValue(null);

      await expect(service.resend('a1')).rejects.toBeInstanceOf(
        LoginResendUnknownException,
      );

      expect(challenges.reissue).not.toHaveBeenCalled();
    });

    it.each(['blocked', 'deleted', null])(
      'sends nothing when the user is now %j',
      async (status) => {
        challenges.lockUserStatus.mockResolvedValue(status);

        await expect(service.resend('a1')).rejects.toBeInstanceOf(
          LoginResendUnknownException,
        );

        expect(challenges.reissue).not.toHaveBeenCalled();
        expect(mail.send).not.toHaveBeenCalled();
      },
    );

    it('answers 503 and keeps the new secret when the email cannot be sent', async () => {
      mail.send.mockRejectedValue(new Error('smtp down'));

      await expect(service.resend('a1')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );

      expect(challenges.reissue).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        'login.challenge_email_failed',
        expect.objectContaining({ source: 'resend' }),
      );
    });
  });
});
