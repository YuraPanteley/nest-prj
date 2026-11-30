import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { MailService } from '@/core/mail/mail.service';
import { User, UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';
import { ConfirmRegistrationDto } from '@/modules/auth/dto/confirm-registration.dto';
import { RegisterDto } from '@/modules/auth/dto/register.dto';
import { ResendRegistrationDto } from '@/modules/auth/dto/resend-registration.dto';
import { ChallengeConsumedReason } from '@/modules/auth/entities/registration-challenge.entity';
import { RegistrationChallengeRepository } from '@/modules/auth/repositories/registration-challenge.repository';
import { RegistrationSecretsService } from '@/modules/auth/services/registration-secrets.service';
import { RegistrationSettings } from '@/modules/auth/entities/registration-settings.entity';
import { RegistrationSettingsRepository } from '@/modules/auth/repositories/registration-settings.repository';
import {
  AttemptsExhaustedException,
  InvalidConfirmationException,
  RegistrationUnavailableException,
  ResendTooEarlyException,
  ResendUnknownException,
} from '@/modules/auth/exceptions/registration.exceptions';
import type {
  AccountSummary,
  ConfirmationMethod,
  ConfirmationRequired,
  RegisterResult,
} from '@/modules/auth/types/registration.types';

const CHALLENGE_TTL_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

/** What the transaction decided; the email is sent only after the commit. */
interface PendingOutcome {
  userId: string;
  email: string;
  code: string | undefined;
  token: string | undefined;
  response: ConfirmationRequired;
}

type CodeOutcome =
  | { kind: 'confirmed'; account: AccountSummary }
  | { kind: 'invalid' }
  | { kind: 'exhausted' };

@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);

  constructor(
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    private readonly mailService: MailService,
    private readonly usersService: UsersService,
    private readonly secrets: RegistrationSecretsService,
    private readonly settingsRepository: RegistrationSettingsRepository,
    private readonly challengeRepository: RegistrationChallengeRepository,
  ) {}

  /**
   * Not transactional itself: the user and the attempt are committed first,
   * then the email is sent. If the mail fails, they stay saved (spec 1.3.1)
   * and the caller gets 503, so the user can use resend.
   */
  async register(dto: RegisterDto): Promise<RegisterResult> {
    // Failures are exceptions that describe themselves, the global
    // AuditExceptionFilter writes their audit record. Only successes are here.
    const outcome = await this.registerInTransaction(dto);

    if ('id' in outcome) {
      this.audit.log('registration.succeeded', {
        userId: outcome.id,
        email: outcome.email,
        status: 'active',
      });
      return outcome;
    }

    this.audit.log('registration.succeeded', {
      userId: outcome.userId,
      email: outcome.email,
      status: 'pending',
    });
    await this.sendConfirmationMailOrFail(outcome);
    return outcome.response;
  }

  @Transactional()
  private async registerInTransaction(
    dto: RegisterDto,
  ): Promise<AccountSummary | PendingOutcome> {
    const settings = await this.getSettings(dto.email);

    if (!settings.confirmationRequired) {
      const user = await this.usersService.create({
        email: dto.email,
        password: dto.password,
        status: UserStatus.Active,
      });
      return this.toAccount(user);
    }

    const user = await this.usersService.create({
      email: dto.email,
      password: dto.password,
      status: UserStatus.Pending,
    });

    const { code, token } = this.generateSecrets(settings);
    const challenge = await this.challengeRepository.create({
      userId: user.id,
      codeHash: code ? this.secrets.hashCode(user.id, code) : null,
      tokenHash: token ? this.secrets.hashToken(token) : null,
      lastSentAt: new Date(),
    });

    return {
      userId: user.id,
      email: user.email,
      code,
      token,
      response: this.buildConfirmationResponse(challenge.id, code, token),
    };
  }

  /**
   * Not transactional itself on purpose: a wrong code must be answered with an
   * error AFTER its transaction committed, otherwise the rollback would also
   * undo the attempts counter and the code could be guessed without limit.
   */
  async confirm(dto: ConfirmRegistrationDto): Promise<AccountSummary> {
    if (dto.token !== undefined) {
      const account = await this.confirmByToken(dto.token);
      this.audit.log('confirmation.succeeded', {
        userId: account.id,
        method: 'magic_link',
      });
      return account;
    }

    if (!dto.attemptId || !dto.code) {
      throw new InvalidConfirmationException('otp');
    }
    const outcome = await this.confirmByCode(dto.attemptId, dto.code);
    if (outcome.kind === 'exhausted') {
      throw new AttemptsExhaustedException(dto.attemptId);
    }
    if (outcome.kind === 'invalid') {
      throw new InvalidConfirmationException('otp', dto.attemptId);
    }

    this.audit.log('confirmation.succeeded', {
      userId: outcome.account.id,
      method: 'otp',
      attemptId: dto.attemptId,
    });
    return outcome.account;
  }

  /** The throw rolls everything back: a failed token costs nothing. */
  @Transactional()
  private async confirmByToken(token: string): Promise<AccountSummary> {
    const userId = await this.challengeRepository.consumeByTokenHash(
      this.secrets.hashToken(token),
      CHALLENGE_TTL_MINUTES,
    );
    // One answer for an unknown, used or expired token.
    if (!userId) {
      throw new InvalidConfirmationException('magic_link');
    }

    // If the user is no longer pending, the throw rolls back the consume too.
    const activated = await this.usersService.activatePending(userId);
    const user = activated ? await this.usersService.findById(userId) : null;
    if (!user) {
      throw new InvalidConfirmationException('magic_link');
    }
    return this.toAccount(user);
  }

  /** Never throws for a wrong code, so the attempt it counted is committed. */
  @Transactional()
  private async confirmByCode(
    attemptId: string,
    code: string,
  ): Promise<CodeOutcome> {
    const challenge = await this.challengeRepository.findById(attemptId);
    if (!challenge) {
      return { kind: 'invalid' };
    }
    if (
      challenge.consumedReason === ChallengeConsumedReason.AttemptsExhausted
    ) {
      return { kind: 'exhausted' };
    }
    if (challenge.consumedAt) {
      return { kind: 'invalid' };
    }

    // Expired or already closed attempts return null here and are not counted.
    const matched = await this.challengeRepository.verifyCode({
      challengeId: challenge.id,
      codeHash: this.secrets.hashCode(challenge.userId, code),
      ttlMinutes: CHALLENGE_TTL_MINUTES,
      maxAttempts: MAX_CODE_ATTEMPTS,
    });
    if (!matched) {
      return { kind: 'invalid' };
    }

    const activated = await this.usersService.activatePending(challenge.userId);
    const user = activated
      ? await this.usersService.findById(challenge.userId)
      : null;
    return user
      ? { kind: 'confirmed', account: this.toAccount(user) }
      : { kind: 'invalid' };
  }

  /**
   * Sends a fresh code/link by the same method(s) as the previous attempt,
   * regardless of the current settings (spec 1.3.2). Same commit-then-send
   * order as `register`.
   */
  async resend(dto: ResendRegistrationDto): Promise<ConfirmationRequired> {
    const outcome = await this.resendInTransaction(dto);

    this.audit.log('resend.accepted', {
      userId: outcome.userId,
      attemptId: outcome.response.attemptId,
      email: outcome.email,
    });
    await this.sendConfirmationMailOrFail(outcome);
    return outcome.response;
  }

  @Transactional()
  private async resendInTransaction(
    dto: ResendRegistrationDto,
  ): Promise<PendingOutcome> {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || user.status !== UserStatus.Pending) {
      throw new ResendUnknownException(dto.email);
    }

    const previous = await this.challengeRepository.findLatestByUserId(user.id);
    if (!previous) {
      throw new ResendUnknownException(dto.email);
    }

    const code = previous.codeHash ? this.secrets.generateCode() : undefined;
    const token = previous.tokenHash ? this.secrets.generateToken() : undefined;

    const attemptId = await this.challengeRepository.reissue({
      userId: user.id,
      codeHash: code ? this.secrets.hashCode(user.id, code) : null,
      tokenHash: token ? this.secrets.hashToken(token) : null,
      cooldownSeconds: RESEND_COOLDOWN_SECONDS,
    });
    if (!attemptId) {
      throw new ResendTooEarlyException(dto.email, RESEND_COOLDOWN_SECONDS);
    }

    return {
      userId: user.id,
      email: user.email,
      code,
      token,
      response: this.buildConfirmationResponse(attemptId, code, token),
    };
  }

  /** Settings are read inside the caller's transaction, no cache. */
  private async getSettings(email: string): Promise<RegistrationSettings> {
    const settings = await this.settingsRepository.get();
    if (!settings) {
      throw new RegistrationUnavailableException(email);
    }
    return settings;
  }

  /** Only the methods enabled in settings are issued. */
  private generateSecrets(settings: RegistrationSettings): {
    code: string | undefined;
    token: string | undefined;
  } {
    return {
      code: settings.otpEnabled ? this.secrets.generateCode() : undefined,
      token: settings.magicLinkEnabled
        ? this.secrets.generateToken()
        : undefined,
    };
  }

  private toAccount(
    user: Pick<User, 'id' | 'email' | 'status'>,
  ): AccountSummary {
    return { id: user.id, email: user.email, status: user.status };
  }

  private buildConfirmationResponse(
    attemptId: string,
    code: string | undefined,
    token: string | undefined,
  ): ConfirmationRequired {
    let method: ConfirmationMethod = 'magic_link';
    if (code && token) {
      method = 'otp_and_magic_link';
    } else if (code) {
      method = 'otp';
    }

    return {
      confirmationRequired: true,
      method,
      attemptId,
      expiresInSeconds: CHALLENGE_TTL_MINUTES * 60,
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
    };
  }

  private async sendConfirmationMailOrFail(
    outcome: PendingOutcome,
  ): Promise<void> {
    const { userId, email, code, token, response } = outcome;
    const auditData = {
      userId,
      attemptId: response.attemptId,
      email,
      method: response.method,
    };
    const lines = ['Confirm your email to finish registration.'];
    if (code) {
      lines.push(`Your code: ${code}`);
    }
    if (token) {
      const baseUrl = this.config.get('PUBLIC_APP_URL').replace(/\/+$/, '');
      lines.push(
        `Or open the link: ${baseUrl}/register/confirm?token=${token}`,
      );
    }
    lines.push(`It is valid for ${CHALLENGE_TTL_MINUTES} minutes.`);

    try {
      await this.mailService.send({
        to: email,
        subject: 'Confirm your registration',
        text: lines.join('\n\n'),
      });
      this.audit.log('confirmation.email_sent', auditData);
    } catch (error) {
      // The user and the attempt are already saved; resend can deliver again.
      this.audit.log('confirmation.email_failed', auditData);
      this.logger.error(
        'Failed to send confirmation email',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException(
        'Confirmation email could not be sent, try resend later',
      );
    }
  }
}
