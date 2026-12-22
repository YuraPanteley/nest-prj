import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { envelopeOf, ResponseMetaBody } from '@/core/response/envelope-schema';
import { LoginThrottle } from '@/core/throttler/login-throttle.decorator';
import { setAuthCookies } from '@/modules/auth/auth-cookies';
import {
  ConfirmLoginMagicLinkDto,
  ConfirmLoginOtpDto,
  ResendLoginDto,
} from '@/modules/auth/dto/login-confirmation.dto';
import type { LoginResult } from '@/modules/auth/services/login.service';
import { LoginConfirmationService } from '@/modules/auth/services/login-confirmation.service';
import {
  AccountSummary,
  ConfirmationRequired,
  ErrorBody,
} from '@/modules/auth/types/registration.types';

/**
 * The second step of a login, when LOGIN_EMAIL_CONFIRMATION_ENABLED is on.
 * The stricter login limit covers every route here; each route keeps its own
 * counter per client IP.
 */
@ApiExtraModels(AccountSummary, ConfirmationRequired, ResponseMetaBody)
@ApiTags('auth')
@LoginThrottle()
@Controller('auth/login')
export class LoginConfirmationController {
  constructor(private readonly confirmation: LoginConfirmationService) {}

  @Post('confirm/otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finish a login with attemptId + the code from the email',
    description:
      'The tokens are not in the body: both come as HttpOnly cookies ' +
      '(access_token and refresh_token) in this one response.',
  })
  @ApiResponse({
    status: 200,
    description: 'Logged in: both cookies are set.',
    schema: envelopeOf(AccountSummary),
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input, or the code is wrong, expired or used. Always the ' +
      'same answer.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests, or the 5 code tries are used up.',
    type: ErrorBody,
  })
  async confirmByOtp(
    @Body() dto: ConfirmLoginOtpDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AccountSummary> {
    const result = await this.confirmation.confirmByOtp(
      dto.attemptId,
      dto.code,
    );
    return finish(reply, result);
  }

  @Post('confirm/magic-link')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finish a login with the token from the email link',
    description:
      'The tokens are not in the body: both come as HttpOnly cookies ' +
      '(access_token and refresh_token) in this one response.',
  })
  @ApiResponse({
    status: 200,
    description: 'Logged in: both cookies are set.',
    schema: envelopeOf(AccountSummary),
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input, or the link is wrong, expired or used. Always the ' +
      'same answer.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests.',
    type: ErrorBody,
  })
  async confirmByMagicLink(
    @Body() dto: ConfirmLoginMagicLinkDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AccountSummary> {
    const result = await this.confirmation.confirmByMagicLink(dto.token);
    return finish(reply, result);
  }

  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a new code or link for an open login attempt',
    description:
      'Uses the method of the attempt itself. The previous code or link ' +
      'stops working. Possible once per 60 seconds.',
  })
  @ApiResponse({
    status: 202,
    description: 'A new email was sent.',
    schema: envelopeOf(ConfirmationRequired),
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input, or the attempt is unknown or closed. Always the same ' +
      'answer.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description:
      'Too many requests, or the last email was sent less than 60 seconds ' +
      'ago (retryAfterSeconds in the body).',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 503,
    description: 'The email could not be sent, try again later.',
    type: ErrorBody,
  })
  resend(@Body() dto: ResendLoginDto): Promise<ConfirmationRequired> {
    return this.confirmation.resend(dto.attemptId);
  }
}

/** Cookies out, and only what the API may reveal about the account. */
function finish(reply: FastifyReply, result: LoginResult): AccountSummary {
  setAuthCookies(reply, result);
  const { id, email, status } = result.user;
  return { id, email, status };
}
