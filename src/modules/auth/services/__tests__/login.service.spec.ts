import * as argon2 from 'argon2';

import { AuditRecord } from '@/core/audit/audit-events';
import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { User, UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { InvalidCredentialsException } from '../../exceptions/login.exceptions';
import { DummyPasswordHash } from '../dummy-password-hash.service';
import { LoginConfirmationService } from '../login-confirmation.service';
import { LoginService } from '../login.service';
import { TokenService } from '../token.service';

// The real argon2, only watched: the calls are counted, the work is done.
jest.mock('argon2', () => {
  const actual = jest.requireActual<typeof import('argon2')>('argon2');
  return {
    ...actual,
    hash: jest.fn(actual.hash),
    verify: jest.fn(actual.verify),
  };
});

const PASSWORD = 'Passw0rdX';

describe('LoginService.checkCredentials', () => {
  let passwordHash: string;
  let usersService: { findForLogin: jest.Mock };
  let dummy: { verify: jest.Mock };
  let service: LoginService;

  const userWith = (status: UserStatus): User =>
    ({
      id: 'u1',
      email: 'john@example.com',
      passwordHash,
      status,
    }) as User;

  /** The audit record of the refusal; fails the test if nothing was thrown. */
  async function refusalOf(
    email: string,
    password: string,
  ): Promise<AuditRecord> {
    const error: unknown = await service.checkCredentials(email, password).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(InvalidCredentialsException);
    return (error as InvalidCredentialsException).toAuditRecord();
  }

  beforeAll(async () => {
    passwordHash = await argon2.hash(PASSWORD);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    usersService = { findForLogin: jest.fn() };
    dummy = { verify: jest.fn().mockResolvedValue(undefined) };
    service = new LoginService(
      usersService as unknown as UsersService,
      dummy as unknown as DummyPasswordHash,
      {} as TokenService, // checkCredentials makes no tokens
      {} as ConfigService,
      {} as AuditLogService, // checkCredentials writes no audit record itself
      {} as LoginConfirmationService, // only login() uses it
    );
  });

  it('returns the user, without the password hash, for the right password of an active user', async () => {
    usersService.findForLogin.mockResolvedValue(userWith(UserStatus.Active));

    const result = await service.checkCredentials('john@example.com', PASSWORD);

    expect(result).toEqual({
      id: 'u1',
      email: 'john@example.com',
      status: UserStatus.Active,
    });
    expect(result).not.toHaveProperty('passwordHash');
    expect(dummy.verify).not.toHaveBeenCalled();
  });

  it('passes the email as it came, the users service normalizes it', async () => {
    usersService.findForLogin.mockResolvedValue(null);

    await refusalOf('  John@Example.COM ', PASSWORD);

    expect(usersService.findForLogin).toHaveBeenCalledWith(
      '  John@Example.COM ',
    );
  });

  it('refuses a wrong password and records the user id', async () => {
    usersService.findForLogin.mockResolvedValue(userWith(UserStatus.Active));

    await expect(
      refusalOf('john@example.com', 'WrongPassw0rd'),
    ).resolves.toEqual({
      event: 'login.failed',
      data: { userId: 'u1', reason: 'wrong_password' },
    });
  });

  it('does the work of a password check for an unknown email, refuses and records the email', async () => {
    usersService.findForLogin.mockResolvedValue(null);

    await expect(refusalOf('nobody@example.com', PASSWORD)).resolves.toEqual({
      event: 'login.failed',
      data: { email: 'nobody@example.com', reason: 'unknown_user' },
    });

    expect(dummy.verify).toHaveBeenCalledWith(PASSWORD);
    expect(argon2.verify).not.toHaveBeenCalled();
  });

  it.each([
    UserStatus.Pending,
    UserStatus.Blocked,
    UserStatus.Deleting,
    UserStatus.Deleted,
  ])(
    'refuses the right password of a %s user, after checking the password',
    async (status) => {
      usersService.findForLogin.mockResolvedValue(userWith(status));

      await expect(refusalOf('john@example.com', PASSWORD)).resolves.toEqual({
        event: 'login.failed',
        data: { userId: 'u1', reason: 'not_active' },
      });

      // Same cost as for an active user: the password was checked first.
      expect(argon2.verify).toHaveBeenCalledWith(passwordHash, PASSWORD);
      expect(dummy.verify).not.toHaveBeenCalled();
    },
  );

  it('says "wrong password" when the password is wrong and the user is not active either', async () => {
    usersService.findForLogin.mockResolvedValue(userWith(UserStatus.Blocked));

    await expect(
      refusalOf('john@example.com', 'WrongPassw0rd'),
    ).resolves.toEqual({
      event: 'login.failed',
      data: { userId: 'u1', reason: 'wrong_password' },
    });
  });
});
