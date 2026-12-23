import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { MailService } from '@/core/mail/mail.service';
import { EmailTakenException } from '@/modules/users/email-taken.exception';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';
import { RegistrationChallengeRepository } from '@/modules/auth/repositories/registration-challenge.repository';
import { RegistrationSecretsService } from '@/modules/auth/services/registration-secrets.service';
import { RegistrationSettingsRepository } from '@/modules/auth/repositories/registration-settings.repository';
import { ChallengeConsumedReason } from '@/modules/auth/entities/registration-challenge.entity';
import {
  AttemptsExhaustedException,
  ConfirmationEmailNotSentException,
  InvalidConfirmationException,
  ResendTooEarlyException,
  ResendUnknownException,
} from '@/modules/auth/exceptions/registration.exceptions';
import { RegistrationService } from '@/modules/auth/services/registration.service';

// @Transactional() needs a real database connection. In a unit test it is
// replaced with a decorator that does nothing, so the method runs as is.
jest.mock('typeorm-transactional', () => ({
  Transactional: () => () => undefined,
}));

describe('RegistrationService', () => {
  let service: RegistrationService;

  // Fake collaborators: each method is a jest.fn() we can program and inspect.
  const usersService = {
    create: jest.fn(),
    activatePending: jest.fn(),
    findById: jest.fn(),
    findByEmail: jest.fn(),
  };
  const mailService = { send: jest.fn() };
  const audit = { log: jest.fn() };
  const settingsRepository = { get: jest.fn() };
  const config = { get: jest.fn() };
  const secrets = {
    generateCode: jest.fn(),
    generateToken: jest.fn(),
    hashCode: jest.fn(),
    hashToken: jest.fn(),
  };
  const challengeRepository = {
    create: jest.fn(),
    consumeByTokenHash: jest.fn(),
    findById: jest.fn(),
    verifyCode: jest.fn(),
    findLatestByUserId: jest.fn(),
    reissue: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        RegistrationService,
        { provide: UsersService, useValue: usersService },
        { provide: MailService, useValue: mailService },
        { provide: AuditLogService, useValue: audit },
        {
          provide: RegistrationSettingsRepository,
          useValue: settingsRepository,
        },
        { provide: ConfigService, useValue: config },
        { provide: RegistrationSecretsService, useValue: secrets },
        {
          provide: RegistrationChallengeRepository,
          useValue: challengeRepository,
        },
      ],
    }).compile();

    service = module.get(RegistrationService);
  });

  describe('register', () => {
    it('creates an active user and sends no email when confirmation is off', async () => {
      settingsRepository.get.mockResolvedValue({ confirmationRequired: false });
      usersService.create.mockResolvedValue({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });

      const result = await service.register({
        email: 'john@example.com',
        password: 'Passw0rdX',
      });

      expect(usersService.create).toHaveBeenCalledWith({
        email: 'john@example.com',
        password: 'Passw0rdX',
        status: UserStatus.Active,
      });
      expect(result).toEqual({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });
      expect(mailService.send).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith('registration.succeeded', {
        userId: 'user-1',
        email: 'john@example.com',
        status: 'active',
      });
    });

    /** Confirmation on, the chosen method, everything succeeds. */
    function arrangePendingRegistration(
      confirmationMethod: 'otp' | 'magic_link' = 'otp',
    ): void {
      settingsRepository.get.mockResolvedValue({
        confirmationRequired: true,
        confirmationMethod,
      });
      usersService.create.mockResolvedValue({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Pending,
      });
      secrets.generateCode.mockReturnValue('123456');
      secrets.generateToken.mockReturnValue('tok-abc');
      secrets.hashCode.mockReturnValue('code-hash');
      secrets.hashToken.mockReturnValue('token-hash');
      challengeRepository.create.mockResolvedValue({ id: 'attempt-1' });
      config.get.mockReturnValue('http://app.test');
      mailService.send.mockResolvedValue(undefined);
    }

    it('creates a pending user, saves only the hash and emails the code when the method is otp', async () => {
      arrangePendingRegistration();

      const result = await service.register({
        email: 'john@example.com',
        password: 'Passw0rdX',
      });

      expect(usersService.create).toHaveBeenCalledWith({
        email: 'john@example.com',
        password: 'Passw0rdX',
        status: UserStatus.Pending,
      });
      // The database gets the hashes, never the plain code or token.
      expect(secrets.hashCode).toHaveBeenCalledWith('user-1', '123456');
      // ONE method: no token is made at all.
      expect(secrets.generateToken).not.toHaveBeenCalled();
      expect(challengeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          codeHash: 'code-hash',
          tokenHash: null,
        }),
      );
      // The plain values go only to the email.
      expect(mailService.send).toHaveBeenCalledTimes(1);
      const [[mail]] = mailService.send.mock.calls as [
        [{ to: string; text: string }],
      ];
      expect(mail.to).toBe('john@example.com');
      expect(mail.text).toContain('123456');
      expect(mail.text).not.toContain('token=');
      // The API answer has the attempt id, but no code and no token.
      expect(result).toEqual({
        confirmationRequired: true,
        method: 'otp',
        attemptId: 'attempt-1',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(JSON.stringify(result)).not.toContain('123456');
      expect(audit.log).toHaveBeenCalledWith('confirmation.email_sent', {
        userId: 'user-1',
        attemptId: 'attempt-1',
        email: 'john@example.com',
        method: 'otp',
      });
    });

    it('emails only the link, and makes no code, when the method is magic_link', async () => {
      arrangePendingRegistration('magic_link');

      const result = await service.register({
        email: 'john@example.com',
        password: 'Passw0rdX',
      });

      expect(secrets.generateCode).not.toHaveBeenCalled();
      expect(secrets.hashToken).toHaveBeenCalledWith('tok-abc');
      expect(challengeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ codeHash: null, tokenHash: 'token-hash' }),
      );
      const [[mail]] = mailService.send.mock.calls as [[{ text: string }]];
      expect(mail.text).toContain(
        'http://app.test/register/confirm?token=tok-abc',
      );
      expect(mail.text).not.toMatch(/Your code/);
      expect(result).toMatchObject({ method: 'magic_link' });
      expect(JSON.stringify(result)).not.toContain('tok-abc');
    });

    it('answers 503 but keeps the user and the attempt when the email cannot be sent', async () => {
      arrangePendingRegistration();
      mailService.send.mockRejectedValue(new Error('smtp down'));
      // The service logs the SMTP error; keep the test output clean.
      jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(
        service.register({ email: 'john@example.com', password: 'Passw0rdX' }),
      ).rejects.toBeInstanceOf(ConfirmationEmailNotSentException);

      // Both were created before the send, nothing rolls them back.
      expect(usersService.create).toHaveBeenCalledTimes(1);
      expect(challengeRepository.create).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith('confirmation.email_failed', {
        userId: 'user-1',
        attemptId: 'attempt-1',
        email: 'john@example.com',
        method: 'otp',
      });
      expect(audit.log).not.toHaveBeenCalledWith(
        'confirmation.email_sent',
        expect.anything(),
      );
    });

    it('passes the 409 on and creates no attempt and no email when the email is taken', async () => {
      arrangePendingRegistration();
      usersService.create.mockRejectedValue(
        new EmailTakenException('john@example.com'),
      );

      await expect(
        service.register({ email: 'john@example.com', password: 'Passw0rdX' }),
      ).rejects.toBeInstanceOf(EmailTakenException);

      expect(challengeRepository.create).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
      // A failure is written by the global filter from the exception itself,
      // so the service logs nothing here.
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('confirm by token', () => {
    it('activates the user and returns the account when the token is valid', async () => {
      secrets.hashToken.mockReturnValue('token-hash');
      challengeRepository.consumeByTokenHash.mockResolvedValue('user-1');
      usersService.activatePending.mockResolvedValue(true);
      usersService.findById.mockResolvedValue({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });

      const result = await service.confirm({ token: 'tok-abc' });

      // Only the hash is looked up, the plain token never reaches the repository.
      expect(secrets.hashToken).toHaveBeenCalledWith('tok-abc');
      expect(challengeRepository.consumeByTokenHash).toHaveBeenCalledWith(
        'token-hash',
        10,
      );
      expect(usersService.activatePending).toHaveBeenCalledWith('user-1');
      expect(result).toEqual({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });
      expect(audit.log).toHaveBeenCalledWith('confirmation.succeeded', {
        userId: 'user-1',
        method: 'magic_link',
      });
    });

    it('answers 400 and activates nobody when the token is unknown, used or expired', async () => {
      secrets.hashToken.mockReturnValue('token-hash');
      // The repository returns null for all three cases.
      challengeRepository.consumeByTokenHash.mockResolvedValue(null);

      await expect(
        service.confirm({ token: 'tok-abc' }),
      ).rejects.toBeInstanceOf(InvalidConfirmationException);

      expect(usersService.activatePending).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('answers 400 when the user is no longer pending', async () => {
      secrets.hashToken.mockReturnValue('token-hash');
      challengeRepository.consumeByTokenHash.mockResolvedValue('user-1');
      usersService.activatePending.mockResolvedValue(false);

      await expect(
        service.confirm({ token: 'tok-abc' }),
      ).rejects.toBeInstanceOf(InvalidConfirmationException);

      // The throw rolls the consumed token back in a real transaction; a unit
      // test with fakes cannot see that, the e2e test will.
      expect(usersService.findById).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('confirm by code', () => {
    const openAttempt = {
      id: 'attempt-1',
      userId: 'user-1',
      consumedAt: null,
      consumedReason: null,
    };
    const dto = { attemptId: 'attempt-1', code: '123456' };

    it('activates the user and returns the account when the code is right', async () => {
      challengeRepository.findById.mockResolvedValue(openAttempt);
      secrets.hashCode.mockReturnValue('code-hash');
      challengeRepository.verifyCode.mockResolvedValue(true);
      usersService.activatePending.mockResolvedValue(true);
      usersService.findById.mockResolvedValue({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });

      const result = await service.confirm(dto);

      // The code is hashed together with the user id, only the hash is compared.
      expect(secrets.hashCode).toHaveBeenCalledWith('user-1', '123456');
      expect(challengeRepository.verifyCode).toHaveBeenCalledWith({
        challengeId: 'attempt-1',
        codeHash: 'code-hash',
        ttlMinutes: 10,
        maxAttempts: 5,
      });
      expect(result).toEqual({
        id: 'user-1',
        email: 'john@example.com',
        status: UserStatus.Active,
      });
      expect(audit.log).toHaveBeenCalledWith('confirmation.succeeded', {
        userId: 'user-1',
        method: 'otp',
        attemptId: 'attempt-1',
      });
    });

    it('answers 400 and activates nobody when the code is wrong', async () => {
      challengeRepository.findById.mockResolvedValue(openAttempt);
      secrets.hashCode.mockReturnValue('wrong-hash');
      // null: the code did not match (the attempt itself was counted in SQL).
      challengeRepository.verifyCode.mockResolvedValue(null);

      await expect(service.confirm(dto)).rejects.toBeInstanceOf(
        InvalidConfirmationException,
      );

      expect(challengeRepository.verifyCode).toHaveBeenCalledTimes(1);
      expect(usersService.activatePending).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('answers 429 without checking the code when the attempts are exhausted', async () => {
      challengeRepository.findById.mockResolvedValue({
        ...openAttempt,
        consumedAt: new Date(),
        consumedReason: ChallengeConsumedReason.AttemptsExhausted,
      });

      await expect(service.confirm(dto)).rejects.toBeInstanceOf(
        AttemptsExhaustedException,
      );

      // Even the right code is not looked at once the attempt is closed.
      expect(challengeRepository.verifyCode).not.toHaveBeenCalled();
      expect(usersService.activatePending).not.toHaveBeenCalled();
    });

    it('answers 400 when the attempt is unknown', async () => {
      challengeRepository.findById.mockResolvedValue(null);

      await expect(service.confirm(dto)).rejects.toBeInstanceOf(
        InvalidConfirmationException,
      );

      expect(challengeRepository.verifyCode).not.toHaveBeenCalled();
    });

    it('answers 400 without checking the code when the attempt is already used', async () => {
      challengeRepository.findById.mockResolvedValue({
        ...openAttempt,
        consumedAt: new Date(),
        consumedReason: ChallengeConsumedReason.Confirmed,
      });

      await expect(service.confirm(dto)).rejects.toBeInstanceOf(
        InvalidConfirmationException,
      );

      expect(challengeRepository.verifyCode).not.toHaveBeenCalled();
    });

    it('answers 400 without touching the database when attemptId or code is missing', async () => {
      await expect(service.confirm({ code: '123456' })).rejects.toBeInstanceOf(
        InvalidConfirmationException,
      );

      expect(challengeRepository.findById).not.toHaveBeenCalled();
    });
  });

  describe('resend', () => {
    const dto = { email: 'john@example.com' };
    const pendingUser = {
      id: 'user-1',
      email: 'john@example.com',
      status: UserStatus.Pending,
    };

    /** A pending user whose previous attempt used the given methods. */
    function arrangeResend(previous: {
      codeHash: string | null;
      tokenHash: string | null;
    }): void {
      usersService.findByEmail.mockResolvedValue(pendingUser);
      challengeRepository.findLatestByUserId.mockResolvedValue(previous);
      secrets.generateCode.mockReturnValue('654321');
      secrets.generateToken.mockReturnValue('tok-new');
      secrets.hashCode.mockReturnValue('code-hash');
      secrets.hashToken.mockReturnValue('token-hash');
      challengeRepository.reissue.mockResolvedValue('attempt-2');
      config.get.mockReturnValue('http://app.test');
      mailService.send.mockResolvedValue(undefined);
    }

    it.each([
      ['otp', { codeHash: 'old-code', tokenHash: null }, 'code-hash', null],
      [
        'magic_link',
        { codeHash: null, tokenHash: 'old-token' },
        null,
        'token-hash',
      ],
    ] as const)(
      'issues a fresh attempt by the same method (%s) and emails it',
      async (method, previous, codeHash, tokenHash) => {
        arrangeResend({ ...previous });

        const result = await service.resend(dto);

        expect(challengeRepository.reissue).toHaveBeenCalledWith({
          userId: 'user-1',
          codeHash,
          tokenHash,
          cooldownSeconds: 60,
        });
        expect(result).toMatchObject({ method });
      },
    );

    it('emails the new secret and audits the accepted resend', async () => {
      arrangeResend({ codeHash: 'old-code', tokenHash: null });

      const result = await service.resend(dto);

      expect(mailService.send).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        confirmationRequired: true,
        method: 'otp',
        attemptId: 'attempt-2',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(audit.log).toHaveBeenCalledWith('resend.accepted', {
        userId: 'user-1',
        attemptId: 'attempt-2',
        email: 'john@example.com',
      });
    });

    it('does not issue a code when the previous attempt had only a link', async () => {
      arrangeResend({ codeHash: null, tokenHash: 'old-token' });

      const result = await service.resend(dto);

      // The methods follow the previous attempt, not the current settings.
      expect(secrets.generateCode).not.toHaveBeenCalled();
      expect(challengeRepository.reissue).toHaveBeenCalledWith(
        expect.objectContaining({ codeHash: null, tokenHash: 'token-hash' }),
      );
      expect(result).toMatchObject({ method: 'magic_link' });
    });

    it.each([
      ['the email is unknown', null],
      [
        'the user is already active',
        { ...pendingUser, status: UserStatus.Active },
      ],
    ])('answers 400 and sends nothing when %s', async (_name, user) => {
      usersService.findByEmail.mockResolvedValue(user);

      await expect(service.resend(dto)).rejects.toBeInstanceOf(
        ResendUnknownException,
      );

      expect(challengeRepository.reissue).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('answers 400 when the user has no previous attempt', async () => {
      usersService.findByEmail.mockResolvedValue(pendingUser);
      challengeRepository.findLatestByUserId.mockResolvedValue(null);

      await expect(service.resend(dto)).rejects.toBeInstanceOf(
        ResendUnknownException,
      );

      expect(challengeRepository.reissue).not.toHaveBeenCalled();
    });

    it('answers 429 and sends nothing during the cooldown', async () => {
      arrangeResend({ codeHash: 'old-code', tokenHash: 'old-token' });
      // null: the SQL refused because the last send was less than 60s ago.
      challengeRepository.reissue.mockResolvedValue(null);

      await expect(service.resend(dto)).rejects.toBeInstanceOf(
        ResendTooEarlyException,
      );

      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('answers 503 but keeps the new attempt when the email cannot be sent', async () => {
      arrangeResend({ codeHash: 'old-code', tokenHash: null });
      mailService.send.mockRejectedValue(new Error('smtp down'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(service.resend(dto)).rejects.toBeInstanceOf(
        ConfirmationEmailNotSentException,
      );

      expect(challengeRepository.reissue).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith('confirmation.email_failed', {
        userId: 'user-1',
        attemptId: 'attempt-2',
        email: 'john@example.com',
        method: 'otp',
      });
    });
  });
});
