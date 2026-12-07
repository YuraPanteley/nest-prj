import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { LoginThrottle } from '@/core/throttler/login-throttle.decorator';
import {
  clearAuthCookies,
  REFRESH_COOKIE,
  setAuthCookies,
} from '@/modules/auth/auth-cookies';
import { LoginDto } from '@/modules/auth/dto/login.dto';
import { LoginService } from '@/modules/auth/services/login.service';
import { RefreshService } from '@/modules/auth/services/refresh.service';
import {
  AccountSummary,
  ErrorBody,
} from '@/modules/auth/types/registration.types';

/** The life of a session: login, refresh and logout. */
@ApiTags('auth')
@Controller('auth')
export class SessionController {
  constructor(
    private readonly loginService: LoginService,
    private readonly refreshService: RefreshService,
  ) {}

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
    const result = await this.loginService.login(dto.email, dto.password);

    setAuthCookies(reply, result);
    return toAccountSummary(result.user);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get a new pair of tokens with the refresh cookie',
    description:
      'No body and no password: the refresh_token cookie is the proof. ' +
      'Both cookies are replaced in this one response.',
  })
  @ApiResponse({
    status: 200,
    description: 'Both cookies are replaced.',
    type: AccountSummary,
  })
  @ApiResponse({
    status: 401,
    description:
      'The refresh cookie is missing, broken, forged or expired, or the ' +
      'account may no longer sign in. Always the same answer.',
    type: ErrorBody,
  })
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AccountSummary> {
    const result = await this.refreshService.refresh(
      request.cookies[REFRESH_COOKIE],
    );

    setAuthCookies(reply, result);
    return toAccountSummary(result.user);
  }

  /**
   * Needs no login and no valid token: anyone may clear their own cookies, and
   * there is nothing on the server to end. It can be repeated.
   */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Log out: clear both cookies',
    description:
      'Always succeeds, also without cookies or with invalid ones. ' +
      'Nothing is stored on the server, so only the cookies are cleared.',
  })
  @ApiResponse({ status: 204, description: 'Both cookies are cleared.' })
  logout(@Res({ passthrough: true }) reply: FastifyReply): void {
    clearAuthCookies(reply);
  }
}

/** What the API reveals about the account: no hash, no timestamps. */
function toAccountSummary(user: AccountSummary): AccountSummary {
  return { id: user.id, email: user.email, status: user.status };
}
