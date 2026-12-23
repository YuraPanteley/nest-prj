import * as argon2 from 'argon2';

import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { InvalidCredentialsException } from '../../exceptions/login.exceptions';
import { DummyPasswordHash } from '../dummy-password-hash.service';
import { LoginConfirmationService } from '../login-confirmation.service';
import { LoginService } from '../login.service';
import { TokenService } from '../token.service';

const PASSWORD = 'Passw0rdX';

describe('LoginService.login', () => {
  let usersService: { findForLogin: jest.Mock };
  let tokens: { signAccessToken: jest.Mock; signRefreshToken: jest.Mock };
  let settings: Record<string, unknown>;
  let audit: { log: jest.Mock };
  let confirmation: { start: jest.Mock };
  let service: LoginService;
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await argon2.hash(PASSWORD);
  });

  beforeEach(() => {
    settings = { LOGIN_EMAIL_CONFIRMATION_ENABLED: false };
    audit = { log: jest.fn() };
    confirmation = { start: jest.fn() };
    usersService = {
      findForLogin: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'john@example.com',
        passwordHash,
        status: UserStatus.Active,
      }),
    };
    tokens = {
      signAccessToken: jest.fn().mockResolvedValue('access.jwt'),
      signRefreshToken: jest.fn().mockResolvedValue('refresh.jwt'),
    };
    service = new LoginService(
      usersService as unknown as UsersService,
      { verify: jest.fn() } as unknown as DummyPasswordHash,
      tokens as unknown as TokenService,
      { get: (key: string) => settings[key] } as unknown as ConfigService,
      audit as unknown as AuditLogService,
      confirmation as unknown as LoginConfirmationService,
    );
  });

  describe('with the email confirmation off', () => {
    it('gives both tokens, made for the user, and the user without a hash', async () => {
      const result = await service.login('john@example.com', PASSWORD);

      expect(result).toEqual({
        user: { id: 'u1', email: 'john@example.com', status: 'active' },
        accessToken: 'access.jwt',
        refreshToken: 'refresh.jwt',
      });
      expect(tokens.signAccessToken).toHaveBeenCalledWith('u1');
      expect(tokens.signRefreshToken).toHaveBeenCalledWith('u1');
    });

    it('records the success once, with the user id and nothing else', async () => {
      await service.login('john@example.com', PASSWORD);

      expect(audit.log).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith('login.succeeded', {
        userId: 'u1',
      });
    });

    it('records the success only after both tokens were made', async () => {
      const order: string[] = [];
      tokens.signAccessToken.mockImplementation(() => {
        order.push('access');
        return Promise.resolve('access.jwt');
      });
      tokens.signRefreshToken.mockImplementation(() => {
        order.push('refresh');
        return Promise.resolve('refresh.jwt');
      });
      audit.log.mockImplementation(() => order.push('audit'));

      await service.login('john@example.com', PASSWORD);

      expect(order).toEqual(['access', 'refresh', 'audit']);
    });

    it('records no success when a token cannot be made', async () => {
      tokens.signRefreshToken.mockRejectedValue(new Error('no key'));

      await expect(service.login('john@example.com', PASSWORD)).rejects.toThrow(
        'no key',
      );

      expect(audit.log).not.toHaveBeenCalled();
    });

    it('makes no token when the password is wrong', async () => {
      await expect(
        service.login('john@example.com', 'WrongPassw0rd'),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);

      expect(tokens.signAccessToken).not.toHaveBeenCalled();
      expect(tokens.signRefreshToken).not.toHaveBeenCalled();
      // The refusal is recorded by the exception filter, not as a success.
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('makes no token for an account that is not active', async () => {
      usersService.findForLogin.mockResolvedValue({
        id: 'u1',
        email: 'john@example.com',
        passwordHash,
        status: UserStatus.Blocked,
      });

      await expect(
        service.login('john@example.com', PASSWORD),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);

      expect(tokens.signAccessToken).not.toHaveBeenCalled();
    });
  });

  describe('with the email confirmation on', () => {
    const required = {
      confirmationRequired: true,
      method: 'otp',
      attemptId: 'a1',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    };

    it('starts the second step and makes no token when the setting is on', async () => {
      // ConfigService gives a real boolean: Joi converted the text of .env.
      settings.LOGIN_EMAIL_CONFIRMATION_ENABLED = true;
      confirmation.start.mockResolvedValue(required);

      const result = await service.login('john@example.com', PASSWORD);

      expect(result).toBe(required);
      expect(confirmation.start).toHaveBeenCalledTimes(1);
      // The user comes from the password check, without a hash.
      expect(confirmation.start).toHaveBeenCalledWith({
        id: 'u1',
        email: 'john@example.com',
        status: 'active',
      });
      expect(tokens.signAccessToken).not.toHaveBeenCalled();
      expect(tokens.signRefreshToken).not.toHaveBeenCalled();
      // Not a success: the person is not in yet.
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('passes on the refusal of the second step (for example the 60 s pause)', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_ENABLED = true;
      confirmation.start.mockRejectedValue(new Error('too early'));

      await expect(service.login('john@example.com', PASSWORD)).rejects.toThrow(
        'too early',
      );

      expect(tokens.signAccessToken).not.toHaveBeenCalled();
    });

    it('answers 401 to a wrong password, before any attempt is made', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_ENABLED = true;

      await expect(
        service.login('john@example.com', 'WrongPassw0rd'),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);

      expect(confirmation.start).not.toHaveBeenCalled();
    });

    it('answers 401 to an account that is not active, before any attempt is made', async () => {
      settings.LOGIN_EMAIL_CONFIRMATION_ENABLED = true;
      usersService.findForLogin.mockResolvedValue({
        id: 'u1',
        email: 'john@example.com',
        passwordHash,
        status: UserStatus.Blocked,
      });

      await expect(
        service.login('john@example.com', PASSWORD),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);

      expect(confirmation.start).not.toHaveBeenCalled();
    });

    it('does not use the second step when the setting is off', async () => {
      await service.login('john@example.com', PASSWORD);

      expect(confirmation.start).not.toHaveBeenCalled();
    });
  });
});
