import { SetMetadata } from '@nestjs/common';

export const LOGIN_THROTTLE_KEY = 'throttle:login';

/**
 * Marks a route as subject to the stricter `login` throttler
 * (LOGIN_THROTTLE_* in the config), on top of the global one. The limit is
 * checked by a guard, so it counts before the body is validated and before
 * any password hash is computed.
 */
export const LoginThrottle = () => SetMetadata(LOGIN_THROTTLE_KEY, true);
