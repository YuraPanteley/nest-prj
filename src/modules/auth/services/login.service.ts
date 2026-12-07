import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { UserStatus } from '@/modules/users/user.entity';
import { PublicUser, UsersService } from '@/modules/users/users.service';

import { InvalidCredentialsException } from '../exceptions/login.exceptions';
import type { ConfirmationRequired } from '../types/registration.types';
import { DummyPasswordHash } from './dummy-password-hash.service';
import { LoginConfirmationService } from './login-confirmation.service';
import { TokenService } from './token.service';

export interface LoginResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class LoginService {
  constructor(
    private readonly usersService: UsersService,
    private readonly dummyPasswordHash: DummyPasswordHash,
    private readonly tokenService: TokenService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly confirmation: LoginConfirmationService,
  ) {}

  /**
   * Login by email and password. With the email confirmation off, the user
   * gets both tokens at once.
   *
   * With it on, the password is only the first step: an email with a code or
   * a link is sent and the answer is `ConfirmationRequired`. No token is made
   * until the second step is passed (see LoginConfirmationService).
   */
  async login(
    email: string,
    password: string,
  ): Promise<LoginResult | ConfirmationRequired> {
    const user = await this.checkCredentials(email, password);

    if (
      String(this.config.get('LOGIN_EMAIL_CONFIRMATION_ENABLED')) === 'true'
    ) {
      return this.confirmation.start(user);
    }

    const [accessToken, refreshToken] = await Promise.all([
      this.tokenService.signAccessToken(user.id),
      this.tokenService.signRefreshToken(user.id),
    ]);
    // After the tokens exist: a login that failed half way is not a success.
    this.audit.log('login.succeeded', { userId: user.id });
    return { user, accessToken, refreshToken };
  }

  /**
   * The user when the email and the password are right and the account is
   * `active`, otherwise `InvalidCredentialsException`. Every refusal looks the
   * same to the client (an unknown email, a wrong password, any other status)
   * and costs the same time: the password is always checked, against a dummy
   * hash when there is no such user, and the status is looked at only after
   * that. The exception keeps the real reason for the audit log.
   */
  async checkCredentials(email: string, password: string): Promise<PublicUser> {
    const user = await this.usersService.findForLogin(email);

    if (!user) {
      await this.dummyPasswordHash.verify(password);
      throw new InvalidCredentialsException({ email, reason: 'unknown_user' });
    }

    const { passwordHash, ...publicUser } = user;
    const passwordMatches = await argon2.verify(passwordHash, password);

    if (!passwordMatches) {
      throw new InvalidCredentialsException({
        userId: user.id,
        reason: 'wrong_password',
      });
    }
    if (user.status !== UserStatus.Active) {
      throw new InvalidCredentialsException({
        userId: user.id,
        reason: 'not_active',
      });
    }
    // The hash is dropped here: the caller never gets it.
    return publicUser;
  }
}
