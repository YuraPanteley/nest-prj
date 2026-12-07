import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ConfigService } from '@/core/config/config.service';

import { LoginThrottle } from '../login-throttle.decorator';
import { RegistrationThrottle } from '../registration-throttle.decorator';
import { createThrottlerOptions } from '../throttler-options';

class Routes {
  @LoginThrottle()
  login() {}

  @RegistrationThrottle()
  register() {}

  plain() {}
}

/** A request context that points at one handler of `Routes`. */
const contextOf = (handler: keyof Routes) =>
  ({
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
  }) as unknown as ExecutionContext;

describe('createThrottlerOptions', () => {
  const settings: Record<string, number> = {
    THROTTLE_GLOBAL_TTL: 10000,
    THROTTLE_GLOBAL_LIMIT: 10,
    REGISTRATION_THROTTLE_TTL: 60000,
    REGISTRATION_THROTTLE_LIMIT: 5,
    LOGIN_THROTTLE_TTL: 30000,
    LOGIN_THROTTLE_LIMIT: 7,
  };
  const config = {
    get: (key: string) => settings[key],
  } as unknown as ConfigService;
  const options = createThrottlerOptions(config, new Reflector());
  const named = (name: string) => options.find((o) => o.name === name)!;

  it('has the global, the registration and the login throttler', () => {
    expect(options.map((o) => o.name)).toEqual([
      'default',
      'registration',
      'login',
    ]);
  });

  it('takes the numbers of the login throttler from the LOGIN_THROTTLE_* settings', () => {
    expect(named('login')).toMatchObject({ ttl: 30000, limit: 7 });
  });

  it('keeps the numbers of the other throttlers as they were', () => {
    expect(named('default')).toMatchObject({ ttl: 10000, limit: 10 });
    expect(named('registration')).toMatchObject({ ttl: 60000, limit: 5 });
  });

  describe('the login throttler', () => {
    const skipIf = (handler: keyof Routes) =>
      named('login').skipIf!(contextOf(handler));

    it('applies to a route marked with @LoginThrottle()', () => {
      expect(skipIf('login')).toBe(false);
    });

    it.each(['register', 'plain'] as const)(
      'is skipped for the route %s',
      (handler) => {
        expect(skipIf(handler)).toBe(true);
      },
    );
  });

  describe('the registration throttler', () => {
    const skipIf = (handler: keyof Routes) =>
      named('registration').skipIf!(contextOf(handler));

    it('applies to a route marked with @RegistrationThrottle() only', () => {
      expect(skipIf('register')).toBe(false);
      expect(skipIf('login')).toBe(true);
      expect(skipIf('plain')).toBe(true);
    });
  });

  it('never skips the global throttler', () => {
    expect(named('default').skipIf).toBeUndefined();
  });
});
