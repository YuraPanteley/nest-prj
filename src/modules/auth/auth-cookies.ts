import type { FastifyReply } from 'fastify';

import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from './services/token.service';

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

/**
 * The policy of both cookies. No `domain`, so a cookie is host-only and is
 * never sent to subdomains. `httpOnly` keeps it away from scripts, `secure`
 * and `sameSite: strict` keep it off plain http and off requests started by
 * other sites. The token is signed already, so the cookie is not signed again.
 */
const COOKIE_POLICY = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
} as const;

/** Both cookies go out in one response; each lives as long as its token. */
export function setAuthCookies(
  reply: FastifyReply,
  tokens: { accessToken: string; refreshToken: string },
): void {
  reply.setCookie(ACCESS_COOKIE, tokens.accessToken, {
    ...COOKIE_POLICY,
    maxAge: ACCESS_TOKEN_TTL_SECONDS,
  });
  reply.setCookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...COOKIE_POLICY,
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  });
}

/**
 * Asks the browser to drop both cookies. It works the same whether they are
 * present or not, so logging out can be repeated. The path must be the one
 * the cookies were set with, or the browser keeps them.
 */
export function clearAuthCookies(reply: FastifyReply): void {
  reply.clearCookie(ACCESS_COOKIE, COOKIE_POLICY);
  reply.clearCookie(REFRESH_COOKIE, COOKIE_POLICY);
}
