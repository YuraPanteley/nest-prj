import fastifyCookie from '@fastify/cookie';
import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';

import { InvalidTokenException } from '@/modules/auth/exceptions/token.exceptions';
import { TokenService } from '@/modules/auth/services/token.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { AccessTokenGuard } from '../access-token.guard';
import { CurrentUserId } from '../current-user-id.decorator';

/** A route that exists only for this test: it shows what the guard hands on. */
@Controller('protected')
class ProtectedController {
  @Get()
  @UseGuards(AccessTokenGuard)
  whoAmI(@CurrentUserId() userId: string) {
    return { userId };
  }

  @Get('open')
  open() {
    return { open: true };
  }
}

/**
 * The real guard, decorator, Nest and Fastify over real HTTP, with the token
 * and user services replaced: no database is needed.
 */
describe('AccessTokenGuard over HTTP', () => {
  let app: NestFastifyApplication;
  let tokens: { verifyAccessToken: jest.Mock };
  let usersService: { findById: jest.Mock };

  beforeAll(async () => {
    tokens = { verifyAccessToken: jest.fn() };
    usersService = { findById: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [ProtectedController],
      providers: [
        AccessTokenGuard,
        { provide: TokenService, useValue: tokens },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.register(fastifyCookie);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    tokens.verifyAccessToken.mockReset();
    usersService.findById.mockReset();
  });

  const get = (url: string, cookies?: Record<string, string>) =>
    app.inject({ method: 'GET', url, cookies });

  const GENERAL_401 = {
    statusCode: 401,
    message: 'Invalid or missing token',
    error: 'Unauthorized',
  };

  it('answers 200 with the user id for a good cookie of an active user', async () => {
    tokens.verifyAccessToken.mockResolvedValue({ userId: 'u1' });
    usersService.findById.mockResolvedValue({
      id: 'u1',
      status: UserStatus.Active,
    });

    const response = await get('/protected', { access_token: 'access.jwt' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ userId: 'u1' });
    expect(tokens.verifyAccessToken).toHaveBeenCalledWith('access.jwt');
  });

  it('leaves a route without the guard open', async () => {
    const response = await get('/protected/open');

    expect(response.statusCode).toBe(200);
    expect(tokens.verifyAccessToken).not.toHaveBeenCalled();
  });

  describe('the same general 401 for every refusal', () => {
    it.each([
      'missing',
      'malformed',
      'signature',
      'expired',
      'claims',
      'token_use',
    ] as const)('for the token category %s', async (reason) => {
      tokens.verifyAccessToken.mockRejectedValue(
        new InvalidTokenException(reason),
      );

      const response = await get('/protected', { access_token: 'x' });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERAL_401);
    });

    it('for a user that does not exist', async () => {
      tokens.verifyAccessToken.mockResolvedValue({ userId: 'u1' });
      usersService.findById.mockResolvedValue(null);

      const response = await get('/protected', { access_token: 'x' });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERAL_401);
    });

    it.each([
      UserStatus.Pending,
      UserStatus.Blocked,
      UserStatus.Deleting,
      UserStatus.Deleted,
    ])('for a %s user', async (status) => {
      tokens.verifyAccessToken.mockResolvedValue({ userId: 'u1' });
      usersService.findById.mockResolvedValue({ id: 'u1', status });

      const response = await get('/protected', { access_token: 'x' });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERAL_401);
    });

    it('for a request that has only the refresh cookie', async () => {
      tokens.verifyAccessToken.mockRejectedValue(
        new InvalidTokenException('missing'),
      );

      const response = await get('/protected', {
        refresh_token: 'refresh.jwt',
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERAL_401);
      expect(tokens.verifyAccessToken).toHaveBeenCalledWith(undefined);
    });

    it('without a hint about the reason or the user', async () => {
      tokens.verifyAccessToken.mockResolvedValue({ userId: 'u1' });
      usersService.findById.mockResolvedValue({
        id: 'u1',
        status: UserStatus.Blocked,
      });

      const response = await get('/protected', { access_token: 'x' });

      expect(response.body).not.toMatch(/user_inactive|blocked|u1/);
    });
  });
});
