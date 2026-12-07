import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerOptions } from '@nestjs/throttler';

import { ConfigService } from '@/core/config/config.service';
import { LOGIN_THROTTLE_KEY } from './login-throttle.decorator';
import { REGISTRATION_THROTTLE_KEY } from './registration-throttle.decorator';

/**
 * The throttlers of the application. Kept apart from the module (which loads
 * the whole configuration when it is imported) so the numbers and the routes
 * they apply to can be tested without a server and without an environment.
 */
export function createThrottlerOptions(
  config: ConfigService,
  reflector: Reflector,
): ThrottlerOptions[] {
  /** Skips a throttler for every route that is not marked with `key`. */
  const onlyForMarked = (key: string) => (context: ExecutionContext) =>
    !reflector.getAllAndOverride<boolean>(key, [
      context.getHandler(),
      context.getClass(),
    ]);

  return [
    // Applies to every route.
    {
      name: 'default',
      ttl: Number(config.get('THROTTLE_GLOBAL_TTL')),
      limit: Number(config.get('THROTTLE_GLOBAL_LIMIT')),
    },
    // Applies only to routes marked with @RegistrationThrottle().
    // The counter is kept per route and per client IP.
    {
      name: 'registration',
      ttl: Number(config.get('REGISTRATION_THROTTLE_TTL')),
      limit: Number(config.get('REGISTRATION_THROTTLE_LIMIT')),
      skipIf: onlyForMarked(REGISTRATION_THROTTLE_KEY),
    },
    // Applies only to routes marked with @LoginThrottle(). It limits guesses
    // of a password: the counter is per route and per client IP.
    {
      name: 'login',
      ttl: Number(config.get('LOGIN_THROTTLE_TTL')),
      limit: Number(config.get('LOGIN_THROTTLE_LIMIT')),
      skipIf: onlyForMarked(LOGIN_THROTTLE_KEY),
    },
  ];
}
