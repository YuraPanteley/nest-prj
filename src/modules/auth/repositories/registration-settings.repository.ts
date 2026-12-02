import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { RegistrationSettings } from '@/modules/auth/entities/registration-settings.entity';

@Injectable()
export class RegistrationSettingsRepository {
  constructor(
    @InjectRepository(RegistrationSettings)
    private readonly repository: Repository<RegistrationSettings>,
  ) {}

  /** The table holds a single row with `id = true`; `null` if it is missing. */
  get(): Promise<RegistrationSettings | null> {
    return this.repository.findOneBy({ id: true });
  }
}
