import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { LoginThrottle } from '@/core/throttler/login-throttle.decorator';
import { setAuthCookies } from '@/modules/auth/auth-cookies';
import { LoginDto } from '@/modules/auth/dto/login.dto';
import { LoginService } from '@/modules/auth/services/login.service';
import {
  AccountSummary,
  ErrorBody,
} from '@/modules/auth/types/registration.types';

/** The life of a session: login now, refresh and logout next. */
@ApiTags('auth')
@Controller('auth')
export class SessionController {
  constructor(private readonly loginService: LoginService) {}

  // Only this route: refresh and logout get no password guesses to limit.
  @Post('login')
  @LoginThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log in by email and password',
    description:
      'The tokens are not in the body: both come as HttpOnly cookies ' +
      '(access_token and refresh_token) in this one response.',
  })
  @ApiResponse({
    status: 200,
    description: 'Logged in: both cookies are set.',
    type: AccountSummary,
  })
  @ApiResponse({ status: 400, description: 'Invalid input.', type: ErrorBody })
  @ApiResponse({
    status: 401,
    description:
      'The email or the password is wrong, or the account may not sign in. ' +
      'Always the same answer.',
    type: ErrorBody,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests.',
    type: ErrorBody,
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AccountSummary> {
    const { user, accessToken, refreshToken } = await this.loginService.login(
      dto.email,
      dto.password,
    );

    setAuthCookies(reply, { accessToken, refreshToken });
    return { id: user.id, email: user.email, status: user.status };
  }
}
