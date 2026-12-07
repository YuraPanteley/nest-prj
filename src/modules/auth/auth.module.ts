import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { UsersModule } from '@/modules/users/users.module';
import { RegistrationChallenge } from '@/modules/auth/entities/registration-challenge.entity';
import { RegistrationChallengeRepository } from '@/modules/auth/repositories/registration-challenge.repository';
import { RegistrationSecretsService } from '@/modules/auth/services/registration-secrets.service';
import { RegistrationController } from '@/modules/auth/controllers/registration.controller';
import { RegistrationService } from '@/modules/auth/services/registration.service';
import { RegistrationSettingsRepository } from '@/modules/auth/repositories/registration-settings.repository';
import { RegistrationSettings } from '@/modules/auth/entities/registration-settings.entity';
import { LoginService } from '@/modules/auth/services/login.service';
import { DummyPasswordHash } from '@/modules/auth/services/dummy-password-hash.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([RegistrationSettings, RegistrationChallenge]),
    UsersModule,
    MailModule,
  ],
  controllers: [RegistrationController],
  providers: [
    RegistrationService,
    LoginService,
    DummyPasswordHash,
    RegistrationSecretsService,
    RegistrationSettingsRepository,
    RegistrationChallengeRepository,
  ],
})
export class AuthModule {}
