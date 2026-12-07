import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { UsersModule } from '@/modules/users/users.module';
import { RegistrationChallenge } from '@/modules/auth/entities/registration-challenge.entity';
import { RegistrationChallengeRepository } from '@/modules/auth/repositories/registration-challenge.repository';
import { RegistrationSecretsService } from '@/modules/auth/services/registration-secrets.service';
import { RegistrationController } from '@/modules/auth/controllers/registration.controller';
import { SessionController } from '@/modules/auth/controllers/session.controller';
import { RegistrationService } from '@/modules/auth/services/registration.service';
import { RegistrationSettingsRepository } from '@/modules/auth/repositories/registration-settings.repository';
import { RegistrationSettings } from '@/modules/auth/entities/registration-settings.entity';
import { LoginService } from '@/modules/auth/services/login.service';
import { DummyPasswordHash } from '@/modules/auth/services/dummy-password-hash.service';
import { TokenService } from '@/modules/auth/services/token.service';
import { RefreshService } from '@/modules/auth/services/refresh.service';
import { AccessTokenGuard } from '@/modules/auth/guards/access-token.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([RegistrationSettings, RegistrationChallenge]),
    UsersModule,
    MailModule,
    // No default secret: every token is signed with its own key, see TokenService.
    JwtModule.register({}),
  ],
  controllers: [RegistrationController, SessionController],
  providers: [
    RegistrationService,
    LoginService,
    RefreshService,
    DummyPasswordHash,
    TokenService,
    RegistrationSecretsService,
    RegistrationSettingsRepository,
    RegistrationChallengeRepository,
    AccessTokenGuard,
  ],
  // A guard used with @UseGuards in another module is built there, so that module
  // must be able to inject what the guard needs: TokenService and UsersService.
  exports: [AccessTokenGuard, TokenService, UsersModule],
})
export class AuthModule {}
