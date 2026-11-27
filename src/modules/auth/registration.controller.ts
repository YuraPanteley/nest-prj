import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { RegistrationThrottle } from '@/core/throttler/registration-throttle.decorator';
import { ConfirmRegistrationDto } from './dto/confirm-registration.dto';
import { RegisterDto } from './dto/register.dto';
import { ResendRegistrationDto } from './dto/resend-registration.dto';
import { RegistrationService } from './registration.service';
import type {
  AccountSummary,
  ConfirmationRequired,
  RegisterResult,
} from './registration.types';

// The stricter limit covers every route of this controller; each route keeps
// its own counter per client IP.
@RegistrationThrottle()
@Controller('auth/register')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  /** 201 with the account, or 202 when a confirmation email was sent. */
  @Post()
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
  confirm(@Body() dto: ConfirmRegistrationDto): Promise<AccountSummary> {
    return this.registrationService.confirm(dto);
  }

  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  resend(@Body() dto: ResendRegistrationDto): Promise<ConfirmationRequired> {
    return this.registrationService.resend(dto);
  }
}
