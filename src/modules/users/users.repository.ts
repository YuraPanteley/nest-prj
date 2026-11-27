import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User, UserStatus } from './user.entity';

@Injectable()
export class UsersRepository {
  constructor(
    @InjectRepository(User)
    private readonly repository: Repository<User>,
  ) {}

  /** Moves a pending user to active. Returns `false` if it was not pending. */
  async activatePending(id: string): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: UserStatus.Pending },
      { status: UserStatus.Active },
    );
    return (result.affected ?? 0) > 0;
  }

  /** `passwordHash` is not selected, see the entity. */
  findById(id: string): Promise<User | null> {
    return this.repository.findOneBy({ id });
  }

  /** `passwordHash` is not selected, see the entity. */
  findByEmail(email: string): Promise<User | null> {
    return this.repository.findOneBy({ email });
  }

  create(data: Pick<User, 'email' | 'passwordHash' | 'status'>): Promise<User> {
    return this.repository.save(this.repository.create(data));
  }
}
