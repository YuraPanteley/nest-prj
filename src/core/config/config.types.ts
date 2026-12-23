/**
 * Every key of the validated configuration with its final type. A key is
 * optional (`?`) only if it may really be missing after validation; keys with
 * a default in config.validation.ts are always set.
 */
export interface Config {
  PORT: number;
  NODE_ENV: 'development' | 'production';

  /**
   * Origins the browser may call the API from (CORS), already split into a
   * list. Exact origins only: scheme + host (+ port), no path, no "*".
   */
  CORS_ALLOWED_ORIGINS: string[];

  /**
   * Cookie secret
   */
  COOKIE_SECRET: string;

  /**
   * Health check options
   */
  HEALTH_CHECK_ENABLED: boolean;

  /**
   * Throttler options
   */
  THROTTLE_GLOBAL_TTL: number;
  THROTTLE_GLOBAL_LIMIT: number;
  /** Stricter limit for register and resend, see @RegistrationThrottle(). */
  REGISTRATION_THROTTLE_TTL: number;
  REGISTRATION_THROTTLE_LIMIT: number;
  /** Stricter limit for login, see @LoginThrottle(). */
  LOGIN_THROTTLE_TTL: number;
  LOGIN_THROTTLE_LIMIT: number;

  /**
   * PostgreSQL database options
   */
  POSTGRES_HOST: string;
  POSTGRES_PORT: number;
  POSTGRES_USER: string;
  POSTGRES_PASSWORD: string;
  POSTGRES_DB: string;
  POSTGRES_SYNCHRONIZE: boolean;
  POSTGRES_LOGGING: boolean;
  POSTGRES_MIGRATIONS_RUN: boolean;

  /**
   * SMTP / mail options
   */
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER: string;
  SMTP_PASSWORD: string;
  MAIL_FROM: string;

  /**
   * Registration options
   */
  AUTH_SECRET_HMAC_KEY: string;
  PUBLIC_APP_URL: string;

  /**
   * Audit log options
   */
  AUDIT_EMAIL_HMAC_KEY: string;

  /**
   * Login options
   */
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  /** Key for the HMACs of login confirmation codes and tokens. */
  LOGIN_CHALLENGE_HMAC_KEY: string;
  LOGIN_EMAIL_CONFIRMATION_ENABLED: boolean;
  /** The one method the server uses; required when the confirmation is on. */
  LOGIN_EMAIL_CONFIRMATION_METHOD?: 'otp' | 'magic_link';
}
