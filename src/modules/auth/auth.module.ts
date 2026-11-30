import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { UsersModule } from '@/modules/users/users.module';
import { RegistrationChallenge } from './registration-challenge.entity';
import { RegistrationChallengeRepository } from './registration-challenge.repository';
import { RegistrationSecretsService } from './registration-secrets.service';
import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';
import { RegistrationSettingsRepository } from './registration-settings.repository';
import { RegistrationSettings } from './registration-settings.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([RegistrationSettings, RegistrationChallenge]),
    UsersModule,
    MailModule,
  ],
  controllers: [RegistrationController],
  providers: [
    RegistrationService,
    RegistrationSecretsService,
    RegistrationSettingsRepository,
    RegistrationChallengeRepository,
  ],
})
export class AuthModule {}
