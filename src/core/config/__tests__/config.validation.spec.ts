import { configValidationSchema } from '../config.validation';

/** `n` bytes of one repeated character, as a base64 key. */
const key = (fill: string, bytes = 32) =>
  Buffer.alloc(bytes, fill).toString('base64');

const SECRET_KEYS = [
  'AUTH_SECRET_HMAC_KEY',
  'AUDIT_EMAIL_HMAC_KEY',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'LOGIN_CHALLENGE_HMAC_KEY',
] as const;

const VALID_ENV: Record<string, unknown> = {
  PORT: 3000,
  NODE_ENV: 'development',
  CORS_ALLOWED_ORIGINS: 'http://localhost:4200',
  COOKIE_SECRET: 'cookie-secret',
  POSTGRES_HOST: 'localhost',
  POSTGRES_PORT: 5432,
  POSTGRES_USER: 'user',
  POSTGRES_PASSWORD: 'password',
  POSTGRES_DB: 'db',
  SMTP_HOST: 'localhost',
  SMTP_PORT: 1025,
  MAIL_FROM: 'App <no-reply@example.com>',
  PUBLIC_APP_URL: 'http://localhost:4200',
  AUTH_SECRET_HMAC_KEY: key('1'),
  AUDIT_EMAIL_HMAC_KEY: key('2'),
  JWT_ACCESS_SECRET: key('3'),
  JWT_REFRESH_SECRET: key('4'),
  LOGIN_CHALLENGE_HMAC_KEY: key('5'),
  JWT_ISSUER: 'issuer',
  JWT_AUDIENCE: 'audience',
};

/** Validates the valid environment with some values replaced (`undefined` removes). */
function validate(overrides: Record<string, unknown> = {}) {
  const result = configValidationSchema.validate(
    { ...VALID_ENV, ...overrides },
    { abortEarly: false },
  );
  return {
    message: result.error?.message,
    value: result.value as Record<string, unknown>,
  };
}

describe('configValidationSchema', () => {
  it('accepts a complete valid environment', () => {
    expect(validate().message).toBeUndefined();
  });

  describe.each(SECRET_KEYS)('%s', (name) => {
    it.each([
      ['is missing', undefined],
      ['is empty', ''],
      ['is not base64', 'not base64 at all!'],
      ['is 16 bytes', key('x', 16)],
      ['is 31 bytes', key('x', 31)],
    ])('is rejected when it %s', (_case, value) => {
      expect(validate({ [name]: value }).message).toContain(name);
    });

    it('is accepted at exactly 32 bytes and longer', () => {
      expect(validate({ [name]: key('x', 32) }).message).toBeUndefined();
      expect(validate({ [name]: key('y', 48) }).message).toBeUndefined();
    });
  });

  describe('keys differ from each other', () => {
    const pairs = SECRET_KEYS.flatMap((first, i) =>
      SECRET_KEYS.slice(i + 1).map((second) => [first, second] as const),
    );

    it.each(pairs)('rejects %s equal to %s', (first, second) => {
      const message = validate({ [second]: VALID_ENV[first] }).message;

      expect(message).toContain(`${second} must differ from ${first}`);
    });

    it('does not put the value of a key into the message', () => {
      const shared = key('z');

      const message = validate({
        JWT_ACCESS_SECRET: shared,
        JWT_REFRESH_SECRET: shared,
      }).message;

      expect(message).toBeDefined();
      expect(message).not.toContain(shared);
    });
  });

  describe.each(['JWT_ISSUER', 'JWT_AUDIENCE'])('%s', (name) => {
    it.each([
      ['is missing', undefined],
      ['is empty', ''],
      ['is only spaces', '   '],
    ])('is rejected when it %s', (_case, value) => {
      expect(validate({ [name]: value }).message).toContain(name);
    });

    it('is trimmed', () => {
      expect(validate({ [name]: '  value  ' }).value[name]).toBe('value');
    });
  });

  describe('CORS_ALLOWED_ORIGINS', () => {
    it('becomes a list, cutting spaces and empty items', () => {
      const { message, value } = validate({
        CORS_ALLOWED_ORIGINS:
          ' http://localhost:4200 , https://app.example.com:8443,, ',
      });

      expect(message).toBeUndefined();
      expect(value.CORS_ALLOWED_ORIGINS).toEqual([
        'http://localhost:4200',
        'https://app.example.com:8443',
      ]);
    });

    it('is required', () => {
      expect(validate({ CORS_ALLOWED_ORIGINS: undefined }).message).toContain(
        'CORS_ALLOWED_ORIGINS',
      );
    });

    it.each([
      '*',
      '',
      ' , ',
      'localhost:4200',
      'ftp://example.com',
      'http://localhost:4200/',
      'http://localhost:4200/app',
      'http://ok.example.com,*',
    ])('rejects %j', (value) => {
      expect(validate({ CORS_ALLOWED_ORIGINS: value }).message).toContain(
        'CORS_ALLOWED_ORIGINS',
      );
    });
  });

  describe('login confirmation', () => {
    it('is off by default and needs no method', () => {
      const { message, value } = validate();

      expect(message).toBeUndefined();
      expect(value.LOGIN_EMAIL_CONFIRMATION_ENABLED).toBe(false);
    });

    it('turns on from the text "true" of an env file', () => {
      const { value } = validate({
        LOGIN_EMAIL_CONFIRMATION_ENABLED: 'true',
        LOGIN_EMAIL_CONFIRMATION_METHOD: 'otp',
      });

      expect(value.LOGIN_EMAIL_CONFIRMATION_ENABLED).toBe(true);
    });

    it('requires a method when it is on', () => {
      expect(
        validate({ LOGIN_EMAIL_CONFIRMATION_ENABLED: 'true' }).message,
      ).toContain('LOGIN_EMAIL_CONFIRMATION_METHOD');
    });

    it.each(['otp', 'magic_link'])('accepts the method %s', (method) => {
      const { message } = validate({
        LOGIN_EMAIL_CONFIRMATION_ENABLED: 'true',
        LOGIN_EMAIL_CONFIRMATION_METHOD: method,
      });

      expect(message).toBeUndefined();
    });

    it.each(['sms', 'otp_and_magic_link', ''])(
      'rejects the method "%s", even while the confirmation is off',
      (method) => {
        expect(
          validate({
            LOGIN_EMAIL_CONFIRMATION_ENABLED: 'false',
            LOGIN_EMAIL_CONFIRMATION_METHOD: method,
          }).message,
        ).toContain('LOGIN_EMAIL_CONFIRMATION_METHOD');
      },
    );

    it('rejects a flag that is not a boolean', () => {
      expect(
        validate({ LOGIN_EMAIL_CONFIRMATION_ENABLED: 'maybe' }).message,
      ).toContain('LOGIN_EMAIL_CONFIRMATION_ENABLED');
    });
  });
});
