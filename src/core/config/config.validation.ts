import Joi from 'joi';

import { Config } from './config.types';

const MIN_SECRET_KEY_BYTES = 32;

/**
 * A base64 string that decodes to at least 32 bytes. The bytes are counted
 * after decoding: counting characters is wrong, because the `=` padding is
 * characters too, so a 31-byte key is as long as a 32-byte one (44 chars).
 */
const secretKey = () =>
  Joi.string()
    .base64()
    .custom((value: string, helpers) =>
      Buffer.from(value, 'base64').length >= MIN_SECRET_KEY_BYTES
        ? value
        : helpers.message({
            custom: `{{#label}} must be at least ${MIN_SECRET_KEY_BYTES} bytes`,
          }),
    );

/**
 * A comma-separated list of exact origins, turned into an array. Cookies are
 * sent with CORS here (credentials), so "*" and anything but a plain origin
 * is refused at start-up instead of silently opening or closing the API.
 */
const originList = () =>
  Joi.string().custom((value: string, helpers) => {
    const origins = value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (origins.length === 0) {
      return helpers.message({
        custom: '{{#label}} must list at least one origin',
      });
    }
    for (const origin of origins) {
      if (!isPlainOrigin(origin)) {
        return helpers.message({
          custom: `{{#label}} has an invalid origin "${origin}": use scheme and host like https://app.example.com, with no path and no trailing slash`,
        });
      }
    }
    return origins;
  });

function isPlainOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === value
    );
  } catch {
    return false;
  }
}

/** Secrets that must never share a value. */
const DISTINCT_SECRET_KEYS: (keyof Config)[] = [
  'AUTH_SECRET_HMAC_KEY',
  'AUDIT_EMAIL_HMAC_KEY',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'LOGIN_CHALLENGE_HMAC_KEY',
];

export const configValidationSchema = Joi.object<Config>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'production').required(),

  /**
   * CORS: the browser origins that may call the API.
   */
  CORS_ALLOWED_ORIGINS: originList().required(),

  /**
   * Cookie secret
   */
  COOKIE_SECRET: Joi.string().required(),

  /**
   * Health check options
   */
  HEALTH_CHECK_ENABLED: Joi.boolean().optional().default(false),

  /**
   * Throttler options
   */
  THROTTLE_GLOBAL_TTL: Joi.number().optional().default(10000),
  THROTTLE_GLOBAL_LIMIT: Joi.number().optional().default(10),
  REGISTRATION_THROTTLE_TTL: Joi.number().optional().default(60000),
  REGISTRATION_THROTTLE_LIMIT: Joi.number().optional().default(5),
  LOGIN_THROTTLE_TTL: Joi.number().optional().default(60000),
  LOGIN_THROTTLE_LIMIT: Joi.number().optional().default(10),

  /**
   * PostgreSQL database options
   */
  POSTGRES_HOST: Joi.string().hostname().required(),
  POSTGRES_PORT: Joi.number().port().required(),
  POSTGRES_USER: Joi.string().required(),
  POSTGRES_PASSWORD: Joi.string().required(),
  POSTGRES_DB: Joi.string().required(),
  POSTGRES_SYNCHRONIZE: Joi.boolean().optional().default(false),
  POSTGRES_LOGGING: Joi.boolean().optional().default(false),
  POSTGRES_MIGRATIONS_RUN: Joi.boolean().optional().default(false),

  /**
   * SMTP / mail options
   */
  SMTP_HOST: Joi.string().hostname().required(),
  SMTP_PORT: Joi.number().port().required(),
  SMTP_SECURE: Joi.boolean().optional().default(false),
  SMTP_USER: Joi.string().allow('').optional().default(''),
  SMTP_PASSWORD: Joi.string().allow('').optional().default(''),
  MAIL_FROM: Joi.string().required(),

  /**
   * Registration options
   * HMAC key: base64, at least 32 bytes
   */
  AUTH_SECRET_HMAC_KEY: secretKey().required(),
  PUBLIC_APP_URL: Joi.string().uri().required(),

  /**
   * Audit log options
   * HMAC key for pseudonymous email ids: base64, at least 32 bytes.
   * It must differ from the other keys, see DISTINCT_SECRET_KEYS.
   */
  AUDIT_EMAIL_HMAC_KEY: secretKey().required(),

  /**
   * Login options
   * Keys: base64, at least 32 bytes. They must differ
   * from the other keys, see DISTINCT_SECRET_KEYS.
   */
  JWT_ACCESS_SECRET: secretKey().required(),
  JWT_REFRESH_SECRET: secretKey().required(),
  LOGIN_CHALLENGE_HMAC_KEY: secretKey().required(),

  /**
   * Written into every token and checked on every request. Spaces are cut
   * off first, and Joi rejects an empty string, so a blank value stops the
   * start as well.
   */
  JWT_ISSUER: Joi.string().trim().required(),
  JWT_AUDIENCE: Joi.string().trim().required(),

  /**
   * Second step of login by email. The server uses one method, chosen here.
   * The method is required only while the confirmation is on, and then it
   * must be exactly `otp` or `magic_link`.
   */
  LOGIN_EMAIL_CONFIRMATION_ENABLED: Joi.boolean().optional().default(false),
  LOGIN_EMAIL_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .when('LOGIN_EMAIL_CONFIRMATION_ENABLED', {
      is: true,
      then: Joi.required(),
      otherwise: Joi.optional(),
    }),
}).custom((config: Config, helpers) => {
  // One key for two jobs would let a leak of one weaken the other, so every
  // secret must be its own random value. Only the names go into the message.
  const owners = new Map<string, keyof Config>();
  for (const name of DISTINCT_SECRET_KEYS) {
    const value = config[name];
    if (typeof value !== 'string') {
      continue; // missing: its own rule reports it
    }
    const owner = owners.get(value);
    if (owner) {
      return helpers.message({ custom: `${name} must differ from ${owner}` });
    }
    owners.set(value, name);
  }
  return config;
});
