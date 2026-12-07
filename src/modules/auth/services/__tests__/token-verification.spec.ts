import { JwtService } from '@nestjs/jwt';

import { AuditRecord } from '@/core/audit/audit-events';
import { ConfigService } from '@/core/config/config.service';

import {
  INVALID_TOKEN,
  InvalidTokenException,
} from '../../exceptions/token.exceptions';
import { TokenService } from '../token.service';

const CONFIG: Record<string, string> = {
  JWT_ACCESS_SECRET: Buffer.alloc(32, 'a').toString('base64'),
  JWT_REFRESH_SECRET: Buffer.alloc(32, 'b').toString('base64'),
  JWT_ISSUER: 'test-issuer',
  JWT_AUDIENCE: 'test-audience',
};

const now = () => Math.floor(Date.now() / 1000);

describe('TokenService verification', () => {
  const jwt = new JwtService();
  const config = { get: (key: string) => CONFIG[key] } as ConfigService;
  const service = new TokenService(jwt, config);

  /** A token made by hand, to be wrong in exactly one way. */
  function forge(
    claims: Record<string, unknown> = {},
    options: {
      secret?: string;
      algorithm?: 'HS256' | 'HS512';
      sub?: string | null;
    } = {},
  ): string {
    const { sub = 'user-1' } = options;
    return jwt.sign(
      {
        token_use: 'access',
        iss: CONFIG.JWT_ISSUER,
        aud: CONFIG.JWT_AUDIENCE,
        exp: now() + 600,
        ...(sub === null ? {} : { sub }),
        ...claims,
      },
      {
        secret: options.secret ?? CONFIG.JWT_ACCESS_SECRET,
        algorithm: options.algorithm ?? 'HS256',
      },
    );
  }

  /** The audit record of the refusal; fails the test if the token passed. */
  async function refusalOf(
    verify: Promise<unknown>,
  ): Promise<{ record: AuditRecord; exception: InvalidTokenException }> {
    const error: unknown = await verify.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(InvalidTokenException);
    const exception = error as InvalidTokenException;
    return { record: exception.toAuditRecord(), exception };
  }

  const rejected = (reason: string, userId?: string): AuditRecord =>
    ({ event: 'jwt.rejected', data: { reason, userId } }) as AuditRecord;

  describe('a good token', () => {
    it('gives the user id of an access token', async () => {
      const token = await service.signAccessToken('user-1');

      await expect(service.verifyAccessToken(token)).resolves.toEqual({
        userId: 'user-1',
      });
    });

    it('gives the user id of a refresh token', async () => {
      const token = await service.signRefreshToken('user-2');

      await expect(service.verifyRefreshToken(token)).resolves.toEqual({
        userId: 'user-2',
      });
    });
  });

  describe('missing', () => {
    it.each([undefined, ''])('refuses %j', async (token) => {
      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('missing'));
    });
  });

  describe('malformed', () => {
    it.each(['not-a-jwt', 'a.b', 'a.b.c', '....', ' '])(
      'refuses %j',
      async (token) => {
        const { record } = await refusalOf(service.verifyAccessToken(token));

        expect(record).toEqual(rejected('malformed'));
      },
    );
  });

  describe('signature', () => {
    it('refuses a token signed with another key', async () => {
      const token = forge({}, { secret: CONFIG.JWT_REFRESH_SECRET });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('signature'));
    });

    it('refuses a token whose payload was changed after signing', async () => {
      const [header, , signature] = forge().split('.');
      const payload = Buffer.from(
        JSON.stringify({
          token_use: 'access',
          iss: CONFIG.JWT_ISSUER,
          aud: CONFIG.JWT_AUDIENCE,
          exp: now() + 600,
          sub: 'someone-else',
        }),
      ).toString('base64url');

      const { record } = await refusalOf(
        service.verifyAccessToken(`${header}.${payload}.${signature}`),
      );

      expect(record).toEqual(rejected('signature'));
    });

    it('refuses a token with the algorithm "none"', async () => {
      const encode = (value: object) =>
        Buffer.from(JSON.stringify(value)).toString('base64url');
      const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        token_use: 'access',
        iss: CONFIG.JWT_ISSUER,
        aud: CONFIG.JWT_AUDIENCE,
        exp: now() + 600,
        sub: 'user-1',
      })}.`;

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('signature'));
    });

    it('refuses another algorithm even with the right key', async () => {
      const token = forge({}, { algorithm: 'HS512' });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('signature'));
    });

    it('refuses a refresh token used as an access token', async () => {
      const token = await service.signRefreshToken('user-1');

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('signature'));
    });

    it('refuses an access token used as a refresh token', async () => {
      const token = await service.signAccessToken('user-1');

      const { record } = await refusalOf(service.verifyRefreshToken(token));

      expect(record).toEqual(rejected('signature'));
    });
  });

  describe('expired', () => {
    it('refuses a token past its time', async () => {
      const token = forge({ exp: now() - 10 });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('expired'));
    });
  });

  describe('claims', () => {
    it('refuses another issuer', async () => {
      const { record } = await refusalOf(
        service.verifyAccessToken(forge({ iss: 'someone-else' })),
      );

      expect(record).toEqual(rejected('claims'));
    });

    it('refuses another audience', async () => {
      const { record } = await refusalOf(
        service.verifyAccessToken(forge({ aud: 'someone-else' })),
      );

      expect(record).toEqual(rejected('claims'));
    });

    it('refuses a token without a user id', async () => {
      const { record } = await refusalOf(
        service.verifyAccessToken(forge({}, { sub: null })),
      );

      expect(record).toEqual(rejected('claims'));
    });

    it('refuses an empty user id', async () => {
      const { record } = await refusalOf(
        service.verifyAccessToken(forge({}, { sub: '' })),
      );

      expect(record).toEqual(rejected('claims'));
    });
  });

  describe('token_use', () => {
    it('refuses a token with the right key but the wrong use, and records the user', async () => {
      const token = forge({ token_use: 'refresh' });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('token_use', 'user-1'));
    });

    it('refuses a token with no use at all', async () => {
      const token = forge({ token_use: undefined });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(record).toEqual(rejected('token_use', 'user-1'));
    });
  });

  describe('what the client sees', () => {
    it('is the same general 401 for every category', async () => {
      const tokens = [
        undefined,
        'not-a-jwt',
        forge({}, { secret: CONFIG.JWT_REFRESH_SECRET }),
        forge({ exp: now() - 10 }),
        forge({ iss: 'someone-else' }),
        forge({ token_use: 'refresh' }),
      ];

      for (const token of tokens) {
        const { exception } = await refusalOf(service.verifyAccessToken(token));

        expect(exception.getStatus()).toBe(401);
        expect(exception.getResponse()).toEqual({
          statusCode: 401,
          message: INVALID_TOKEN,
          error: 'Unauthorized',
        });
      }
    });

    it('never puts the token into the audit record', async () => {
      const token = forge({}, { secret: CONFIG.JWT_REFRESH_SECRET });

      const { record } = await refusalOf(service.verifyAccessToken(token));

      expect(JSON.stringify(record)).not.toContain(token);
    });
  });
});
