import { ExecutionContext } from '@nestjs/common';

import { AuditRecord } from '@/core/audit/audit-events';
import { InvalidTokenException } from '@/modules/auth/exceptions/token.exceptions';
import { TokenService } from '@/modules/auth/services/token.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { AccessTokenGuard } from '../access-token.guard';

describe('AccessTokenGuard', () => {
  let tokens: { verifyAccessToken: jest.Mock };
  let usersService: { findById: jest.Mock };
  let guard: AccessTokenGuard;

  const user = (status: UserStatus) => ({
    id: 'u1',
    email: 'john@example.com',
    status,
  });

  /** A context around a request with the given cookies. */
  function contextWith(cookies: Record<string, string>) {
    const request: Record<string, unknown> = { cookies };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { request, context };
  }

  /** The audit record of the refusal; fails the test if the guard let in. */
  async function refusalOf(
    cookies: Record<string, string>,
  ): Promise<AuditRecord> {
    const error: unknown = await guard
      .canActivate(contextWith(cookies).context)
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(InvalidTokenException);
    return (error as InvalidTokenException).toAuditRecord();
  }

  beforeEach(() => {
    tokens = {
      verifyAccessToken: jest.fn().mockResolvedValue({ userId: 'u1' }),
    };
    usersService = {
      findById: jest.fn().mockResolvedValue(user(UserStatus.Active)),
    };
    guard = new AccessTokenGuard(
      tokens as unknown as TokenService,
      usersService as unknown as UsersService,
    );
  });

  describe('a good access token of an active user', () => {
    it('lets the request in', async () => {
      const { context } = contextWith({ access_token: 'access.jwt' });

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it('stores only the verified user id on the request', async () => {
      const { context, request } = contextWith({ access_token: 'access.jwt' });

      await guard.canActivate(context);

      expect(request).toEqual({
        cookies: { access_token: 'access.jwt' },
        userId: 'u1',
      });
    });

    it('checks the user again on every request, nothing is cached', async () => {
      const { context } = contextWith({ access_token: 'access.jwt' });

      await guard.canActivate(context);
      await guard.canActivate(context);

      expect(tokens.verifyAccessToken).toHaveBeenCalledTimes(2);
      expect(usersService.findById).toHaveBeenCalledTimes(2);
    });

    it('lets the user out the moment the account stops being active', async () => {
      const { context } = contextWith({ access_token: 'access.jwt' });
      await expect(guard.canActivate(context)).resolves.toBe(true);

      usersService.findById.mockResolvedValue(user(UserStatus.Blocked));

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        InvalidTokenException,
      );
    });
  });

  describe('which cookie is read', () => {
    it('checks the access cookie as an access token', async () => {
      await guard.canActivate(
        contextWith({ access_token: 'access.jwt' }).context,
      );

      expect(tokens.verifyAccessToken).toHaveBeenCalledWith('access.jwt');
    });

    it('never takes the refresh cookie for an access token', async () => {
      tokens.verifyAccessToken.mockRejectedValue(
        new InvalidTokenException('missing'),
      );

      await expect(
        refusalOf({ refresh_token: 'refresh.jwt' }),
      ).resolves.toEqual({
        event: 'jwt.rejected',
        data: { reason: 'missing', userId: undefined },
      });
      expect(tokens.verifyAccessToken).toHaveBeenCalledWith(undefined);
      expect(usersService.findById).not.toHaveBeenCalled();
    });
  });

  describe('refusals of the token check', () => {
    it.each([
      'missing',
      'malformed',
      'signature',
      'expired',
      'claims',
      'token_use',
    ] as const)(
      'passes on the category %s and loads no user',
      async (reason) => {
        tokens.verifyAccessToken.mockRejectedValue(
          new InvalidTokenException(reason),
        );

        await expect(refusalOf({ access_token: 'x' })).resolves.toEqual({
          event: 'jwt.rejected',
          data: { reason, userId: undefined },
        });
        expect(usersService.findById).not.toHaveBeenCalled();
      },
    );
  });

  describe('a good token of a user who may not come in', () => {
    it('refuses a user that does not exist, and records the user id', async () => {
      usersService.findById.mockResolvedValue(null);

      await expect(refusalOf({ access_token: 'x' })).resolves.toEqual({
        event: 'jwt.rejected',
        data: { reason: 'user_inactive', userId: 'u1' },
      });
    });

    it.each([
      UserStatus.Pending,
      UserStatus.Blocked,
      UserStatus.Deleting,
      UserStatus.Deleted,
    ])('refuses a %s user, and records the user id', async (status) => {
      usersService.findById.mockResolvedValue(user(status));

      await expect(refusalOf({ access_token: 'x' })).resolves.toEqual({
        event: 'jwt.rejected',
        data: { reason: 'user_inactive', userId: 'u1' },
      });
    });

    it('stores no user id on the request when it refuses', async () => {
      usersService.findById.mockResolvedValue(user(UserStatus.Blocked));
      const { context, request } = contextWith({ access_token: 'x' });

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        InvalidTokenException,
      );

      expect(request).not.toHaveProperty('userId');
    });
  });
});
