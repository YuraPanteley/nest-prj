import Joi from 'joi';

import { Config } from './config.types';

export const configValidationSchema = Joi.object<Config>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'production').required(),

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
   * HMAC key: base64, at least 32 bytes (43+ base64 chars)
   */
  AUTH_SECRET_HMAC_KEY: Joi.string().base64().min(43).required(),
  PUBLIC_APP_URL: Joi.string().uri().required(),

  /**
   * Audit log options
   * HMAC key for pseudonymous email ids: base64, at least 32 bytes.
   * Must differ from AUTH_SECRET_HMAC_KEY.
   */
  AUDIT_EMAIL_HMAC_KEY: Joi.string()
    .base64()
    .min(43)
    .invalid(Joi.ref('AUTH_SECRET_HMAC_KEY'))
    .required(),
});
