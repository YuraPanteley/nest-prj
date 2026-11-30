import { SetMetadata } from '@nestjs/common';

export const REGISTRATION_THROTTLE_KEY = 'throttle:registration';

/**
 * Marks a route as subject to the stricter `registration` throttler
 * (REGISTRATION_THROTTLE_* in the config), on top of the global one.
 */
export const RegistrationThrottle = () =>
  SetMetadata(REGISTRATION_THROTTLE_KEY, true);
