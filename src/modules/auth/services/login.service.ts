import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

import { UserStatus } from '@/modules/users/user.entity';
import { PublicUser, UsersService } from '@/modules/users/users.service';

import { InvalidCredentialsException } from '../exceptions/login.exceptions';
import { DummyPasswordHash } from './dummy-password-hash.service';

@Injectable()
export class LoginService {
  constructor(
    private readonly usersService: UsersService,
    private readonly dummyPasswordHash: DummyPasswordHash,
  ) {}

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
