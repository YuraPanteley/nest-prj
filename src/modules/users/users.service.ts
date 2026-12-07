/* eslint-disable @typescript-eslint/no-unused-vars -- stubs, remove when implemented */
import { Injectable, NotImplementedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { QueryFailedError } from 'typeorm';

import { EmailTakenException } from './email-taken.exception';
import { normalizeEmail } from './normalize-email';
import { User, UserStatus } from './user.entity';
import { UsersRepository } from './users.repository';

const PG_UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string }).code === PG_UNIQUE_VIOLATION
  );
}

export interface CreateUserData {
  email: string;
  /** Plain password, hashed inside the service. */
  password: string;
  /** Decided by the caller (registration flow), not by the users module. */
  status: UserStatus.Pending | UserStatus.Active;
}

/** User without secrets, safe to return to callers. */
export type PublicUser = Omit<User, 'passwordHash'>;

export type UpdateUserData = Partial<
  Pick<User, 'email' | 'passwordHash' | 'status'>
>;

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async create(data: CreateUserData): Promise<PublicUser> {
    const email = normalizeEmail(data.email);
    const passwordHash = await argon2.hash(data.password);

    try {
      const { passwordHash: _hash, ...safeUser } =
        await this.usersRepository.create({
          email,
          passwordHash,
          status: data.status,
        });
      // The hash must not leave the service, callers only need the account data.
      return safeUser;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new EmailTakenException(email);
      }
      throw error;
    }
  }

  /** Moves a pending user to active. Returns `false` if it was not pending. */
  activatePending(id: string): Promise<boolean> {
    return this.usersRepository.activatePending(id);
  }

  update(_id: string, _data: UpdateUserData): Promise<User> {
    throw new NotImplementedException();
  }

  /** The password hash is not loaded. */
  findById(id: string): Promise<User | null> {
    return this.usersRepository.findById(id);
  }

  /** Normalizes the email itself. The password hash is not loaded. */
  findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findByEmail(normalizeEmail(email));
  }

  /**
   * For checking a login only: this user carries `passwordHash`. Compare it
   * and drop it; never return it to a client or write it to a log. Normalizes
   * the email itself. Returns the user in ANY status, the caller decides.
   */
  findForLogin(email: string): Promise<User | null> {
    return this.usersRepository.findByEmailWithPasswordHash(
      normalizeEmail(email),
    );
  }

  remove(_id: string): Promise<void> {
    throw new NotImplementedException();
  }
}
