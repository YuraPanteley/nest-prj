import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { AuditModule } from '@/core/audit/audit.module';
import { ConfigModule } from '@/core/config/config.module';
import { DatabaseModule } from '@/core/database/database.module';
import { HealthModule } from '@/core/health/health.module';
import { MailModule } from '@/core/mail/mail.module';
import { ResponseEnvelopeInterceptor } from '@/core/response/response-envelope.interceptor';
import { ThrottlerModule } from '@/core/throttler/throttler.module';

/**
 *
 * Application modules
 *
 */
import { AuthModule } from '@/modules/auth/auth.module';
import { UsersModule } from '@/modules/users/users.module';

@Module({
  imports: [
    ConfigModule,
    AuditModule,
    DatabaseModule,
    HealthModule,
    MailModule,
    ThrottlerModule,
    /**
     *
     * Application modules
     *
     */
    UsersModule,
    AuthModule,
  ],
  providers: [
    // One shape for every successful response: { data, meta }.
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
