import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import { Transactional } from 'typeorm-transactional';

import { AuditLogService } from '@/core/audit/audit-log.service';
import { ConfigService } from '@/core/config/config.service';
import { loginChallengeEmails, tracer } from '@/core/telemetry/telemetry';
import { MailService } from '@/core/mail/mail.service';
import { UserStatus } from '@/modules/users/user.entity';
import { type PublicUser, UsersService } from '@/modules/users/users.service';
import {
  LoginChallengeConsumedReason,
  LoginChallengeMethod,
} from '@/modules/auth/entities/login-challenge.entity';
import { InvalidCredentialsException } from '@/modules/auth/exceptions/login.exceptions';
import {
  InvalidLoginConfirmationException,
  LoginAttemptsExhaustedException,
  LoginCooldownException,
  LoginResendTooEarlyException,
  LoginResendUnknownException,
} from '@/modules/auth/exceptions/login-confirmation.exceptions';
import { LoginChallengeRepository } from '@/modules/auth/repositories/login-challenge.repository';
import { LoginChallengeSecretsService } from '@/modules/auth/services/login-challenge-secrets.service';
import type { LoginResult } from '@/modules/auth/services/login.service';
import { TokenService } from '@/modules/auth/services/token.service';
import type { ConfirmationRequired } from '@/modules/auth/types/registration.types';

const CHALLENGE_TTL_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

type MailSource = 'login' | 'resend';

/** What the transaction decided; the email is sent only after the commit. */
interface PendingOutcome {
  userId: string;
  email: string;
  code: string | undefined;
  token: string | undefined;
  method: LoginChallengeMethod;
  response: ConfirmationRequired;
}

type CodeOutcome =
  | { kind: 'confirmed'; user: PublicUser }
  | { kind: 'invalid' }
  | { kind: 'exhausted' };

/**
 * The second step of a login: an email with a code or a link, then the tokens.
 * Mirrors the registration confirmation (10 minutes from the last send, 5
 * wrong codes, 60 s between emails), but the METHOD is chosen by the server
 * setting and the user is already `active`, so confirming only lets them in.
 */
@Injectable()
export class LoginConfirmationService {
  private readonly logger = new Logger(LoginConfirmationService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly tokenService: TokenService,
    private readonly secrets: LoginChallengeSecretsService,
    private readonly challenges: LoginChallengeRepository,
    private readonly mailService: MailService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * Called after the password was checked. Not transactional itself: the
   * attempt is committed first, then the email goes out. If the mail fails the
   * attempt stays (the client can use resend) and the answer is 503.
   * No token and no cookie is made here.
   */
  async start(user: PublicUser): Promise<ConfirmationRequired> {
    // A quick look without locks: an early login costs nothing more.
    const age = await this.challenges.findOpenAgeSeconds(user.id);
    if (age !== null && age < RESEND_COOLDOWN_SECONDS) {
      throw new LoginCooldownException(user.id, secondsLeft(age));
    }

    const outcome = await this.startInTransaction(user);
    await this.sendMailOrFail(outcome, 'login');
    return outcome.response;
  }

  /**
   * One transaction, always in the same order: the user row, then the
   * previous attempt. Everything is checked again under the locks, because
   * the quick look above may be out of date.
   */
  @Transactional()
  private async startInTransaction(user: PublicUser): Promise<PendingOutcome> {
    const status = await this.challenges.lockUserStatus(user.id);
    if (status !== UserStatus.Active) {
      // The status changed since the password check: the same neutral 401.
      throw new InvalidCredentialsException({
        userId: user.id,
        reason: 'not_active',
      });
    }

    const previous = await this.challenges.lockOpenByUserId(user.id);
    if (previous) {
      if (previous.ageSeconds < RESEND_COOLDOWN_SECONDS) {
        throw new LoginCooldownException(
          user.id,
          secondsLeft(previous.ageSeconds),
        );
      }
      // The old secret stops working at the moment the new one exists.
      await this.challenges.supersede(previous.id);
    }

    const method = this.configuredMethod();
    const { code, token } = this.generateSecrets(method);
    const attemptId = await this.challenges.create({
      userId: user.id,
      method,
      codeHash: code ? this.secrets.hashCode(user.id, code) : null,
      tokenHash: token ? this.secrets.hashToken(token) : null,
    });

    return {
      userId: user.id,
      email: user.email,
      code,
      token,
      method,
      response: buildResponse(attemptId, method),
    };
  }

  /** Confirms with `attemptId` + the 6-digit code from the email. */
  async confirmByOtp(attemptId: string, code: string): Promise<LoginResult> {
    // Not one transaction with the error: a wrong code must be answered after
    // the counter was committed, or a rollback would let it be guessed freely.
    const outcome = await this.confirmByCode(attemptId, code);
    if (outcome.kind === 'exhausted') {
      throw new LoginAttemptsExhaustedException(attemptId);
    }
    if (outcome.kind === 'invalid') {
      throw new InvalidLoginConfirmationException('otp', attemptId);
    }
    return this.completeLogin(outcome.user, 'otp', attemptId);
  }

  /** Confirms with the token from the link. */
  async confirmByMagicLink(token: string): Promise<LoginResult> {
    const user = await this.confirmByToken(token);
    return this.completeLogin(user, 'magic_link');
  }

  /** The throw rolls everything back: a failed token costs nothing. */
  @Transactional()
  private async confirmByToken(token: string): Promise<PublicUser> {
    const userId = await this.challenges.consumeByTokenHash(
      this.secrets.hashToken(token),
      CHALLENGE_TTL_MINUTES,
    );
    // One answer for an unknown, used, replaced or expired token.
    if (!userId) {
      throw new InvalidLoginConfirmationException('magic_link');
    }

    // The user is checked again: if they cannot sign in any more, the throw
    // also rolls the consume back.
    const user = await this.usersService.findById(userId);
    if (!user || user.status !== UserStatus.Active) {
      throw new InvalidLoginConfirmationException('magic_link');
    }
    return user;
  }

  /** Never throws for a wrong code, so the try it counted is committed. */
  @Transactional()
  private async confirmByCode(
    attemptId: string,
    code: string,
  ): Promise<CodeOutcome> {
    const challenge = await this.challenges.findById(attemptId);
    if (!challenge) {
      return { kind: 'invalid' };
    }
    if (
      challenge.consumedReason ===
      LoginChallengeConsumedReason.AttemptsExhausted
    ) {
      return { kind: 'exhausted' };
    }
    if (challenge.consumedAt) {
      return { kind: 'invalid' };
    }

    // Expired, closed or code-less (magic link) attempts return null here and
    // are not counted.
    const matched = await this.challenges.verifyCode({
      challengeId: challenge.id,
      codeHash: this.secrets.hashCode(challenge.userId, code),
      ttlMinutes: CHALLENGE_TTL_MINUTES,
      maxAttempts: MAX_CODE_ATTEMPTS,
    });
    if (!matched) {
      return { kind: 'invalid' };
    }

    const user = await this.usersService.findById(challenge.userId);
    if (!user || user.status !== UserStatus.Active) {
      return { kind: 'invalid' };
    }
    return { kind: 'confirmed', user };
  }

  /** Both tokens are made only now, after the attempt was consumed. */
  private async completeLogin(
    user: PublicUser,
    method: 'otp' | 'magic_link',
    attemptId?: string,
  ): Promise<LoginResult> {
    const [accessToken, refreshToken] = await Promise.all([
      this.tokenService.signAccessToken(user.id),
      this.tokenService.signRefreshToken(user.id),
    ]);
    this.audit.log('login.confirmed', { userId: user.id, method, attemptId });
    this.audit.log('login.succeeded', { userId: user.id });
    return { user, accessToken, refreshToken };
  }

  /**
   * A new secret for an open attempt, by the attempt's own method (not by the
   * current setting). The old secret stops working. Same commit-then-send
   * order as `start`.
   */
  async resend(attemptId: string): Promise<ConfirmationRequired> {
    const outcome = await this.resendInTransaction(attemptId);
    await this.sendMailOrFail(outcome, 'resend');
    return outcome.response;
  }

  @Transactional()
  private async resendInTransaction(
    attemptId: string,
  ): Promise<PendingOutcome> {
    // Unknown id, or an attempt that is already closed.
    const known = await this.challenges.findById(attemptId);
    if (!known || known.consumedAt) {
      throw new LoginResendUnknownException(attemptId);
    }

    // The same lock order as `start`: the user first, then the attempt.
    const status = await this.challenges.lockUserStatus(known.userId);
    if (status !== UserStatus.Active) {
      throw new LoginResendUnknownException(attemptId);
    }
    const locked = await this.challenges.lockOpenById(attemptId);
    if (!locked) {
      throw new LoginResendUnknownException(attemptId);
    }
    if (locked.ageSeconds < RESEND_COOLDOWN_SECONDS) {
      throw new LoginResendTooEarlyException(
        attemptId,
        secondsLeft(locked.ageSeconds),
      );
    }

    const user = await this.usersService.findById(locked.userId);
    if (!user) {
      throw new LoginResendUnknownException(attemptId);
    }

    const { code, token } = this.generateSecrets(locked.method);
    await this.challenges.reissue(locked.id, {
      codeHash: code ? this.secrets.hashCode(user.id, code) : null,
      tokenHash: token ? this.secrets.hashToken(token) : null,
    });

    return {
      userId: user.id,
      email: user.email,
      code,
      token,
      method: locked.method,
      response: buildResponse(locked.id, locked.method),
    };
  }

  /** The server decides; the config is already validated at start-up. */
  private configuredMethod(): LoginChallengeMethod {
    return String(this.config.get('LOGIN_EMAIL_CONFIRMATION_METHOD')) ===
      'magic_link'
      ? 'magic_link'
      : 'otp';
  }

  private generateSecrets(method: LoginChallengeMethod): {
    code: string | undefined;
    token: string | undefined;
  } {
    return method === 'otp'
      ? { code: this.secrets.generateCode(), token: undefined }
      : { code: undefined, token: this.secrets.generateToken() };
  }

  private async sendMailOrFail(
    outcome: PendingOutcome,
    source: MailSource,
  ): Promise<void> {
    const { userId, email, code, token, method, response } = outcome;
    const auditData = {
      userId,
      attemptId: response.attemptId,
      email,
      method,
      source,
    };
    // The secret goes into the email and nowhere else.
    const lines = ['Confirm your login.'];
    if (code) {
      lines.push(`Your code: ${code}`);
    }
    if (token) {
      const baseUrl = this.config.get('PUBLIC_APP_URL').replace(/\/+$/, '');
      lines.push(`Open the link: ${baseUrl}/login/confirm?token=${token}`);
    }
    lines.push(
      `It is valid for ${CHALLENGE_TTL_MINUTES} minutes. If this was not you, ignore this email.`,
    );

    // A span around the external call: the time spent on the mail server.
    // Only safe attributes: method and source, never the address or the secret.
    const span = tracer.startSpan('login_challenge.send_email', {
      attributes: { 'auth.method': method, 'auth.source': source },
    });
    try {
      await context.with(trace.setSpan(context.active(), span), () =>
        this.mailService.send({
          to: email,
          subject: 'Confirm your login',
          text: lines.join('\n\n'),
        }),
      );
      loginChallengeEmails.add(1, { method, source, result: 'sent' });
      this.audit.log('login.challenge_sent', auditData);
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      loginChallengeEmails.add(1, { method, source, result: 'failed' });
      // The attempt is already saved; resend can deliver again.
      this.audit.log('login.challenge_email_failed', auditData);
      this.logger.error(
        'Failed to send login confirmation email',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException(
        'Confirmation email could not be sent, try resend later',
      );
    } finally {
      // Always ended, even on an error: an open span breaks the trace.
      span.end();
    }
  }
}

function buildResponse(
  attemptId: string,
  method: LoginChallengeMethod,
): ConfirmationRequired {
  return {
    confirmationRequired: true,
    method,
    attemptId,
    expiresInSeconds: CHALLENGE_TTL_MINUTES * 60,
    resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
  };
}

/** Whole seconds still to wait, never 0 for a request that was refused. */
function secondsLeft(ageSeconds: number): number {
  return Math.max(1, Math.ceil(RESEND_COOLDOWN_SECONDS - ageSeconds));
}
