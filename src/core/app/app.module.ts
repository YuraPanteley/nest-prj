import { Module } from '@nestjs/common';

import { AuditModule } from '@/core/audit/audit.module';
import { ConfigModule } from '@/core/config/config.module';
import { DatabaseModule } from '@/core/database/database.module';
import { HealthModule } from '@/core/health/health.module';
import { MailModule } from '@/core/mail/mail.module';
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
})
export class AppModule {}
