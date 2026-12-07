import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ACCESS_COOKIE } from '@/modules/auth/auth-cookies';
import { InvalidTokenException } from '@/modules/auth/exceptions/token.exceptions';
import { TokenService } from '@/modules/auth/services/token.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { AuthenticatedRequest } from './authenticated-request';

/**
 * Lets a request in only with a good access token of an existing `active`
 * user. Use it on a route with `@UseGuards(AccessTokenGuard)`; it is not
 * global, so registration and login stay open.
 *
 * A good signature is not enough: the user is loaded on EVERY request (nothing
 * is cached), so blocking or deleting an account stops its access tokens at
 * once, before they expire.
 *
 * Every refusal is `InvalidTokenException`: the client always sees the same
 * general 401, the category goes to the audit log (`jwt.rejected`).
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly tokenService: TokenService,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    // Only the access cookie: a refresh token is never accepted here (it
    // would also fail the signature check, it has another key).
    const { userId } = await this.tokenService.verifyAccessToken(
      request.cookies[ACCESS_COOKIE],
    );

    const user = await this.usersService.findById(userId);
    if (!user || user.status !== UserStatus.Active) {
      throw new InvalidTokenException('user_inactive', userId);
    }

    // The only thing handed on: the verified user id.
    (request as AuthenticatedRequest).userId = userId;
    return true;
  }
}
