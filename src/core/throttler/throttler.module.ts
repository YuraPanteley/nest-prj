import { Module } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import {
  ThrottlerGuard,
  ThrottlerModule as NestThrottlerModule,
} from '@nestjs/throttler';

import { ConfigModule } from '@/core/config/config.module';
import { ConfigService } from '@/core/config/config.service';
import { REGISTRATION_THROTTLE_KEY } from './registration-throttle.decorator';

@Module({
  imports: [
    NestThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService, Reflector],
      useFactory: (config: ConfigService, reflector: Reflector) => [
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
          skipIf: (context) =>
            !reflector.getAllAndOverride<boolean>(REGISTRATION_THROTTLE_KEY, [
              context.getHandler(),
              context.getClass(),
            ]),
        },
      ],
    }),
  ],
  // Without a guard the limits above would not be enforced at all.
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [NestThrottlerModule],
})
export class ThrottlerModule {}
