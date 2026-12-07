import { randomBytes } from 'crypto';

import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';

/**
 * Makes a login for a user that does not exist cost as much time as a login
 * for a real one. Without it, "unknown email" would answer in a few
 * milliseconds and "wrong password" in about a hundred, and the difference
 * would show which emails are registered.
 *
 * The hash is made once at start from a random password nobody knows, with
 * the same default argon2 parameters as `UsersService.create`. If those
 * parameters ever change there, change them here too (a test guards this).
 */
@Injectable()
export class DummyPasswordHash implements OnModuleInit {
  private hash?: string;

  async onModuleInit(): Promise<void> {
    this.hash = await argon2.hash(randomBytes(32).toString('base64'));
  }

  /** Does the work of a password check. The result is always "wrong". */
  async verify(password: string): Promise<void> {
    if (!this.hash) {
      throw new Error('DummyPasswordHash is used before the module started');
    }
    await argon2.verify(this.hash, password);
  }
}
