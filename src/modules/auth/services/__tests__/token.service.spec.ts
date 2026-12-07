import { JwtService } from '@nestjs/jwt';

import { ConfigService } from '@/core/config/config.service';

import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  TokenService,
} from '../token.service';

const CONFIG: Record<string, string> = {
  JWT_ACCESS_SECRET: Buffer.alloc(32, 'a').toString('base64'),
  JWT_REFRESH_SECRET: Buffer.alloc(32, 'b').toString('base64'),
  JWT_ISSUER: 'test-issuer',
  JWT_AUDIENCE: 'test-audience',
};

describe('TokenService', () => {
  const jwt = new JwtService();
  const config = { get: (key: string) => CONFIG[key] } as ConfigService;
  const service = new TokenService(jwt, config);

  const kinds = [
    {
      use: 'access',
      sign: (userId: string) => service.signAccessToken(userId),
      ownSecret: CONFIG.JWT_ACCESS_SECRET,
      otherSecret: CONFIG.JWT_REFRESH_SECRET,
      ttl: ACCESS_TOKEN_TTL_SECONDS,
      ttlText: '15 minutes',
      expectedTtl: 900,
    },
    {
      use: 'refresh',
      sign: (userId: string) => service.signRefreshToken(userId),
      ownSecret: CONFIG.JWT_REFRESH_SECRET,
      otherSecret: CONFIG.JWT_ACCESS_SECRET,
      ttl: REFRESH_TOKEN_TTL_SECONDS,
      ttlText: '30 days',
      expectedTtl: 2_592_000,
    },
  ];

  describe.each(kinds)(
    'the $use token',
    ({ use, sign, ownSecret, otherSecret, ttl, ttlText, expectedTtl }) => {
      /** The claims of a token that passed the check with its own secret. */
      function verified(token: string) {
        return jwt.verify<Record<string, unknown>>(token, {
          secret: ownSecret,
          issuer: CONFIG.JWT_ISSUER,
          audience: CONFIG.JWT_AUDIENCE,
          algorithms: ['HS256'],
        });
      }

      it('holds the user id, the token use, the issuer and the audience', async () => {
        const token = await sign('user-1');

        expect(verified(token)).toMatchObject({
          sub: 'user-1',
          token_use: use,
          iss: 'test-issuer',
          aud: 'test-audience',
        });
      });

      it('holds nothing else: no role, no email', async () => {
        const claims = verified(await sign('user-1'));

        expect(Object.keys(claims).sort()).toEqual(
          ['aud', 'exp', 'iat', 'iss', 'sub', 'token_use'].sort(),
        );
      });

      it(`lives for ${ttlText}`, async () => {
        const claims = verified(await sign('user-1'));

        expect(ttl).toBe(expectedTtl);
        expect(Number(claims.exp) - Number(claims.iat)).toBe(expectedTtl);
      });

      it('is signed with HS256', async () => {
        const token = await sign('user-1');

        const header = JSON.parse(
          Buffer.from(token.split('.')[0], 'base64url').toString(),
        ) as { alg: string };
        expect(header.alg).toBe('HS256');
      });

      it('is signed with its own key and not with the other one', async () => {
        const token = await sign('user-1');

        expect(() => {
          jwt.verify(token, { secret: otherSecret });
        }).toThrow('invalid signature');
      });
    },
  );

  it('makes different tokens for access and refresh', async () => {
    const [access, refresh] = await Promise.all([
      service.signAccessToken('user-1'),
      service.signRefreshToken('user-1'),
    ]);

    expect(access).not.toBe(refresh);
  });
});
