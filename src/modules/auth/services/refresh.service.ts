import { Injectable } from '@nestjs/common';

import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { InvalidTokenException } from '../exceptions/token.exceptions';
import { LoginResult } from './login.service';
import { TokenService } from './token.service';

@Injectable()
export class RefreshService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly usersService: UsersService,
  ) {}

  /**
   * A new pair of tokens for a good refresh token, without a password.
   *
   * A good signature is not enough: the user is loaded again and must still
   * exist and be `active`, so blocking or deleting an account stops its
   * refresh tokens at once, without a list of sessions on the server. The old
   * refresh token is not cancelled (nothing is stored): it stays valid until
   * it expires, or until its user stops being `active`.
   *
   * Every refusal is `InvalidTokenException`: the same general 401 for the
   * client, the category only in the audit log.
   */
  async refresh(refreshToken: string | undefined): Promise<LoginResult> {
    const { userId } = await this.tokenService.verifyRefreshToken(refreshToken);

    const user = await this.usersService.findById(userId);
    if (!user || user.status !== UserStatus.Active) {
      throw new InvalidTokenException('user_inactive', userId);
    }

    const [newAccessToken, newRefreshToken] = await Promise.all([
      this.tokenService.signAccessToken(user.id),
      this.tokenService.signRefreshToken(user.id),
    ]);
    return {
      user,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }
}
