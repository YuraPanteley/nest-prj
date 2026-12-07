import { createHmac } from 'crypto';

import { ConfigService } from '@/core/config/config.service';

import { LoginChallengeSecretsService } from '../login-challenge-secrets.service';
import { RegistrationSecretsService } from '../registration-secrets.service';

const key = (fill: string) => Buffer.alloc(32, fill).toString('base64');

const serviceWith = (loginKey: string, authKey = key('z')) =>
  new LoginChallengeSecretsService({
    get: (name: string) =>
      name === 'LOGIN_CHALLENGE_HMAC_KEY' ? loginKey : authKey,
  } as unknown as ConfigService);

describe('LoginChallengeSecretsService', () => {
  it('makes 6-digit codes', () => {
    const service = serviceWith(key('c'));

    for (let i = 0; i < 200; i++) {
      expect(service.generateCode()).toMatch(/^\d{6}$/);
    }
  });

  it('makes different 43-character url-safe tokens', () => {
    const service = serviceWith(key('c'));

    const a = service.generateToken();
    const b = service.generateToken();

    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('hashes with HMAC-SHA256 under the login key and its own prefixes', () => {
    const service = serviceWith(key('c'));
    const hmac = (value: string) =>
      createHmac('sha256', Buffer.alloc(32, 'c')).update(value).digest('hex');

    expect(service.hashCode('u1', '123456')).toBe(hmac('login-code:u1:123456'));
    expect(service.hashToken('tok')).toBe(hmac('login-token:tok'));
  });

  it('binds a code to its user', () => {
    const service = serviceWith(key('c'));

    expect(service.hashCode('u1', '123456')).not.toBe(
      service.hashCode('u2', '123456'),
    );
  });

  it('gives other hashes under another key', () => {
    expect(serviceWith(key('c')).hashToken('tok')).not.toBe(
      serviceWith(key('d')).hashToken('tok'),
    );
  });

  it('never matches a registration hash, even for the same key and value', () => {
    const shared = key('c');
    const login = serviceWith(shared);
    const registration = new RegistrationSecretsService({
      get: () => shared,
    } as unknown as ConfigService);

    expect(login.hashToken('tok')).not.toBe(registration.hashToken('tok'));
    expect(login.hashCode('u1', '123456')).not.toBe(
      registration.hashCode('u1', '123456'),
    );
  });
});
