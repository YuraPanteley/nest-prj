import fastifyCookie from '@fastify/cookie';
import Fastify, { FastifyInstance } from 'fastify';

import {
  ACCESS_COOKIE,
  clearAuthCookies,
  REFRESH_COOKIE,
  setAuthCookies,
} from '../auth-cookies';

/** `name=value; Attr; Attr=1` as {value, attributes (lower case)}. */
function parseSetCookie(header: string) {
  const [pair, ...rest] = header.split(';').map((part) => part.trim());
  const [name, ...valueParts] = pair.split('=');
  const attributes = new Map(
    rest.map((attribute) => {
      const [key, ...value] = attribute.split('=');
      return [key.toLowerCase(), value.join('=')] as const;
    }),
  );
  return { name, value: valueParts.join('='), attributes };
}

describe('auth cookies', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(fastifyCookie);
    app.get('/set', (_request, reply) => {
      setAuthCookies(reply, {
        accessToken: 'access.jwt',
        refreshToken: 'refresh.jwt',
      });
      return reply.send({ ok: true });
    });
    app.get('/clear', (_request, reply) => {
      clearAuthCookies(reply);
      return reply.send({ ok: true });
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  /** The two cookies of a response, by name. */
  async function cookiesOf(url: string) {
    const response = await app.inject({ method: 'GET', url });
    const headers = response.headers['set-cookie'] as string[];
    return {
      count: headers.length,
      byName: new Map(
        headers.map((header) => {
          const cookie = parseSetCookie(header);
          return [cookie.name, cookie] as const;
        }),
      ),
    };
  }

  describe('setting', () => {
    it('sends both cookies in one response', async () => {
      const { count, byName } = await cookiesOf('/set');

      expect(count).toBe(2);
      expect(byName.get(ACCESS_COOKIE)?.value).toBe('access.jwt');
      expect(byName.get(REFRESH_COOKIE)?.value).toBe('refresh.jwt');
    });

    it.each([ACCESS_COOKIE, REFRESH_COOKIE])(
      'makes %s host-only, HttpOnly, Secure and SameSite=Strict',
      async (name) => {
        const { byName } = await cookiesOf('/set');
        const { attributes } = byName.get(name)!;

        expect(attributes.has('httponly')).toBe(true);
        expect(attributes.has('secure')).toBe(true);
        expect(attributes.get('samesite')).toBe('Strict');
        expect(attributes.get('path')).toBe('/');
        expect(attributes.has('domain')).toBe(false);
      },
    );

    it('keeps the access cookie for 15 minutes and the refresh cookie for 30 days', async () => {
      const { byName } = await cookiesOf('/set');

      expect(byName.get(ACCESS_COOKIE)?.attributes.get('max-age')).toBe('900');
      expect(byName.get(REFRESH_COOKIE)?.attributes.get('max-age')).toBe(
        '2592000',
      );
    });
  });

  describe('clearing', () => {
    it.each([ACCESS_COOKIE, REFRESH_COOKIE])(
      'empties %s and ends it in the past, with the same path and without a domain',
      async (name) => {
        const { byName } = await cookiesOf('/clear');
        const cookie = byName.get(name)!;

        expect(cookie.value).toBe('');
        expect(cookie.attributes.get('path')).toBe('/');
        expect(cookie.attributes.has('domain')).toBe(false);
        expect(
          new Date(cookie.attributes.get('expires')!).getTime(),
        ).toBeLessThan(Date.now());
      },
    );

    it('clears both cookies even when the request had none', async () => {
      const response = await app.inject({ method: 'GET', url: '/clear' });

      expect(response.statusCode).toBe(200);
      expect(response.headers['set-cookie']).toHaveLength(2);
    });

    it('can be repeated', async () => {
      const first = await app.inject({ method: 'GET', url: '/clear' });
      const second = await app.inject({ method: 'GET', url: '/clear' });

      expect(second.statusCode).toBe(first.statusCode);
      expect(second.headers['set-cookie']).toHaveLength(2);
    });
  });
});
