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
import { RegistrationThrottle } from '@/core/throttler/registration-throttle.decorator';
import { ConfirmRegistrationDto } from '@/modules/auth/dto/confirm-registration.dto';
import { RegisterDto } from '@/modules/auth/dto/register.dto';
import { ResendRegistrationDto } from '@/modules/auth/dto/resend-registration.dto';
import { RegistrationService } from '@/modules/auth/services/registration.service';
import {
  AccountSummary,
  ConfirmationRequired,
  ErrorBody,
  RegisterResult,
} from '@/modules/auth/types/registration.types';

// The stricter limit covers every route of this controller; each route keeps
// its own counter per client IP.
@ApiExtraModels(AccountSummary, ConfirmationRequired, ResponseMetaBody)
@ApiTags('registration')
@RegistrationThrottle()
@Controller('auth/register')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  /** 201 with the account, or 202 when a confirmation email was sent. */
  @Post()
  @ApiOperation({ summary: 'Register by email and password' })
  @ApiResponse({
    status: 201,
    description: 'Confirmation is off: the account is active.',
    schema: envelopeOf(AccountSummary),
  })
  @ApiResponse({
    status: 202,
    description: 'Confirmation is on: an email with a code/link was sent.',
    schema: envelopeOf(ConfirmationRequired),
  })
  @ApiResponse({ status: 400, description: 'Invalid input.', type: ErrorBody })
  @ApiResponse({
    status: 409,
    description: 'The email is already registered.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 503,
    description:
      'The email could not be sent. The account is saved, use resend.',
    type: ErrorBody,
  })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RegisterResult> {
    const result = await this.registrationService.register(dto);
    if ('confirmationRequired' in result) {
      void reply.status(HttpStatus.ACCEPTED);
    }
    return result;
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm the email by a magic-link token or by attemptId + code',
  })
  @ApiResponse({
    status: 200,
    description: 'The account is active.',
    schema: envelopeOf(AccountSummary),
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input, or the token/code is invalid or expired.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests, or the 5 code attempts are used up.',
    type: ErrorBody,
  })
  confirm(@Body() dto: ConfirmRegistrationDto): Promise<AccountSummary> {
    return this.registrationService.confirm(dto);
  }

  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send a new code/link to a pending account' })
  @ApiResponse({
    status: 202,
    description: 'A new email was sent.',
    schema: envelopeOf(ConfirmationRequired),
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input, or no pending account for this email.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests, or resend is on cooldown (60 s).',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 503,
    description: 'The email could not be sent, try again later.',
    type: ErrorBody,
  })
  resend(@Body() dto: ResendRegistrationDto): Promise<ConfirmationRequired> {
    return this.registrationService.resend(dto);
  }
}
