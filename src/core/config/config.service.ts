import { Injectable } from '@nestjs/common';
import { ConfigService as NestConfigService } from '@nestjs/config';

import { Config } from './config.types';

/**
 * Typed access to the validated configuration: `get('PORT')` is a number,
 * `get('SMTP_SECURE')` is a boolean. Joi has already converted the values
 * (see config.validation.ts), so no `Number(...)` is needed at the call site.
 */
@Injectable()
export class ConfigService extends NestConfigService<Config, true> {
  get<T extends keyof Config>(key: T): Config[T] {
    return super.get(key, { infer: true });
  }
}
