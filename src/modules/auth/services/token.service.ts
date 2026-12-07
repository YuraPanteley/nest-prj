import { Injectable } from '@nestjs/common';
import {
  JsonWebTokenError,
  JwtService,
  NotBeforeError,
  TokenExpiredError,
} from '@nestjs/jwt';

import { JwtRejectionReason } from '@/core/audit/audit-events';
import { ConfigService } from '@/core/config/config.service';
import { InvalidTokenException } from '../exceptions/token.exceptions';

/** Access token lifetime: 15 minutes. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** Refresh token lifetime: 30 days. */
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * The algorithm is pinned on purpose, when signing and when checking: the
 * token header must never decide how the token is checked (no `none`, no
 * other algorithm).
 */
const JWT_ALGORITHM = 'HS256';

/** What a good token tells us: the user, and nothing else. */
export interface VerifiedToken {
  userId: string;
}

/**
 * Turns what the JWT library threw into one of our categories. The library
 * tests in this order: the form, the algorithm, the signature, the times,
 * then `aud` and `iss`. Anything unknown counts as malformed: it is refused
 * in any case, only the label in the log would be less exact.
 */
function rejectionReasonOf(error: unknown): JwtRejectionReason {
  // Both of these extend JsonWebTokenError, so they go first.
  if (error instanceof TokenExpiredError) {
    return 'expired';
  }
  if (error instanceof NotBeforeError) {
    return 'claims';
  }
  if (error instanceof JsonWebTokenError) {
    const message = error.message;
    if (
      message === 'invalid signature' ||
      message === 'jwt signature is required' ||
      message === 'invalid algorithm'
    ) {
      return 'signature';
    }
    if (/^jwt (audience|issuer|subject) invalid/.test(message)) {
      return 'claims';
    }
  }
  return 'malformed';
}

/**
 * Makes the tokens. Nothing is kept on the server: a token is valid because
 * its signature, `iss`, `aud` and `exp` are right, and the user it names is
 * checked again each time it is used.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /**
   * The user id is the only data in the token: no role and no email. Roles
   * are always read from the server data. `token_use` makes sure an access
   * token cannot be accepted as a refresh token or the other way round.
   */
  signAccessToken(userId: string): Promise<string> {
    return this.sign(
      userId,
      'access',
      'JWT_ACCESS_SECRET',
      ACCESS_TOKEN_TTL_SECONDS,
    );
  }

  /**
   * Same shape as the access token, but its own key, `token_use: refresh`
   * and 30 days. Nothing about it is stored: logging out only clears the
   * cookie, and a refresh token stops working when its user stops being
   * `active`, or when it expires.
   */
  signRefreshToken(userId: string): Promise<string> {
    return this.sign(
      userId,
      'refresh',
      'JWT_REFRESH_SECRET',
      REFRESH_TOKEN_TTL_SECONDS,
    );
  }

  /**
   * The user id of a good access token. Anything else throws
   * `InvalidTokenException` with the category. A good token proves only that
   * we signed it: the caller must still load the user and require `active`.
   */
  verifyAccessToken(token: string | undefined): Promise<VerifiedToken> {
    return this.verify(token, 'access', 'JWT_ACCESS_SECRET');
  }

  /** Same for a refresh token, checked with the refresh key. */
  verifyRefreshToken(token: string | undefined): Promise<VerifiedToken> {
    return this.verify(token, 'refresh', 'JWT_REFRESH_SECRET');
  }

  private async verify(
    token: string | undefined,
    tokenUse: 'access' | 'refresh',
    secretName: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET',
  ): Promise<VerifiedToken> {
    if (!token) {
      throw new InvalidTokenException('missing');
    }

    let payload: { sub?: unknown; token_use?: unknown };
    try {
      payload = await this.jwt.verifyAsync<typeof payload>(token, {
        secret: this.config.get(secretName),
        issuer: this.config.get('JWT_ISSUER'),
        audience: this.config.get('JWT_AUDIENCE'),
        algorithms: [JWT_ALGORITHM],
      });
    } catch (error) {
      throw new InvalidTokenException(rejectionReasonOf(error));
    }

    // From here the signature is right, so `sub` can be trusted in the log.
    const userId =
      typeof payload.sub === 'string' && payload.sub !== ''
        ? payload.sub
        : undefined;

    if (payload.token_use !== tokenUse) {
      throw new InvalidTokenException('token_use', userId);
    }
    if (!userId) {
      throw new InvalidTokenException('claims');
    }
    return { userId };
  }

  private sign(
    userId: string,
    tokenUse: 'access' | 'refresh',
    secretName: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET',
    ttlSeconds: number,
  ): Promise<string> {
    return this.jwt.signAsync(
      { token_use: tokenUse },
      {
        subject: userId,
        secret: this.config.get(secretName),
        issuer: this.config.get('JWT_ISSUER'),
        audience: this.config.get('JWT_AUDIENCE'),
        algorithm: JWT_ALGORITHM,
        expiresIn: ttlSeconds,
      },
    );
  }
}
