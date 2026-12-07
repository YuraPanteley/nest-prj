import { AuditRecord } from '@/core/audit/audit-events';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { InvalidTokenException } from '../../exceptions/token.exceptions';
import { RefreshService } from '../refresh.service';
import { TokenService } from '../token.service';

describe('RefreshService.refresh', () => {
  let tokens: {
    verifyRefreshToken: jest.Mock;
    signAccessToken: jest.Mock;
    signRefreshToken: jest.Mock;
  };
  let usersService: { findById: jest.Mock };
  let service: RefreshService;

  const user = (status: UserStatus) => ({
    id: 'u1',
    email: 'john@example.com',
    status,
  });

  /** The audit record of the refusal; fails the test if nothing was thrown. */
  async function refusalOf(token: string | undefined): Promise<AuditRecord> {
    const error: unknown = await service.refresh(token).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(InvalidTokenException);
    return (error as InvalidTokenException).toAuditRecord();
  }

  beforeEach(() => {
    tokens = {
      verifyRefreshToken: jest.fn().mockResolvedValue({ userId: 'u1' }),
      signAccessToken: jest.fn().mockResolvedValue('new-access.jwt'),
      signRefreshToken: jest.fn().mockResolvedValue('new-refresh.jwt'),
    };
    usersService = {
      findById: jest.fn().mockResolvedValue(user(UserStatus.Active)),
    };
    service = new RefreshService(
      tokens as unknown as TokenService,
      usersService as unknown as UsersService,
    );
  });

  describe('a good refresh token of an active user', () => {
    it('gives a new pair of tokens made for the user, and the user', async () => {
      const result = await service.refresh('old-refresh.jwt');

      expect(result).toEqual({
        user: user(UserStatus.Active),
        accessToken: 'new-access.jwt',
        refreshToken: 'new-refresh.jwt',
      });
      expect(tokens.signAccessToken).toHaveBeenCalledWith('u1');
      expect(tokens.signRefreshToken).toHaveBeenCalledWith('u1');
    });

    it('checks the token it was given, as a refresh token', async () => {
      await service.refresh('old-refresh.jwt');

      expect(tokens.verifyRefreshToken).toHaveBeenCalledWith('old-refresh.jwt');
    });

    it('loads the user again, by the id in the token', async () => {
      tokens.verifyRefreshToken.mockResolvedValue({ userId: 'u7' });

      await service.refresh('old-refresh.jwt');

      expect(usersService.findById).toHaveBeenCalledWith('u7');
    });
  });

  describe('a refusal', () => {
    it('passes on the refusal of the token check and loads no user', async () => {
      tokens.verifyRefreshToken.mockRejectedValue(
        new InvalidTokenException('expired'),
      );

      await expect(refusalOf('old-refresh.jwt')).resolves.toEqual({
        event: 'jwt.rejected',
        data: { reason: 'expired', userId: undefined },
      });
      expect(usersService.findById).not.toHaveBeenCalled();
      expect(tokens.signAccessToken).not.toHaveBeenCalled();
    });

    it('refuses a missing token', async () => {
      tokens.verifyRefreshToken.mockRejectedValue(
        new InvalidTokenException('missing'),
      );

      await expect(refusalOf(undefined)).resolves.toMatchObject({
        data: { reason: 'missing' },
      });
      expect(tokens.verifyRefreshToken).toHaveBeenCalledWith(undefined);
    });

    it('refuses a good token whose user no longer exists, and records the user id', async () => {
      usersService.findById.mockResolvedValue(null);

      await expect(refusalOf('old-refresh.jwt')).resolves.toEqual({
        event: 'jwt.rejected',
        data: { reason: 'user_inactive', userId: 'u1' },
      });
      expect(tokens.signAccessToken).not.toHaveBeenCalled();
      expect(tokens.signRefreshToken).not.toHaveBeenCalled();
    });

    it.each([
      UserStatus.Pending,
      UserStatus.Blocked,
      UserStatus.Deleting,
      UserStatus.Deleted,
    ])(
      'refuses a good token whose user is %s, and makes no token',
      async (status) => {
        usersService.findById.mockResolvedValue(user(status));

        await expect(refusalOf('old-refresh.jwt')).resolves.toEqual({
          event: 'jwt.rejected',
          data: { reason: 'user_inactive', userId: 'u1' },
        });
        expect(tokens.signAccessToken).not.toHaveBeenCalled();
        expect(tokens.signRefreshToken).not.toHaveBeenCalled();
      },
    );
  });
});
