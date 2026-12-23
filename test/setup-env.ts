/**
 * Runs before every e2e test file, before AppModule is imported.
 * Environment variables set here win over the values of the .env file, so
 * the tests use their own database and are not stopped by the rate limits.
 */
// Jest sets NODE_ENV=test, but the config schema only accepts these two values.
process.env.NODE_ENV = 'development';

process.env.POSTGRES_DB = 'app_e2e';
process.env.POSTGRES_MIGRATIONS_RUN = 'true';

// Limits are tested separately, here they must not get in the way.
process.env.THROTTLE_GLOBAL_LIMIT = '100000';
process.env.REGISTRATION_THROTTLE_LIMIT = '100000';
process.env.LOGIN_THROTTLE_LIMIT = '100000';

// Login keys. The same fixed values on every run, so a failing test can be
// repeated, and different from each other, as the config schema demands.
// They exist only in the e2e process and sign nothing outside of it.
const testKey = (fill: string) => Buffer.alloc(32, fill).toString('base64');
process.env.JWT_ACCESS_SECRET = testKey('a');
process.env.JWT_REFRESH_SECRET = testKey('b');
process.env.LOGIN_CHALLENGE_HMAC_KEY = testKey('c');
process.env.JWT_ISSUER = 'e2e-issuer';
process.env.JWT_AUDIENCE = 'e2e-audience';

// Only read by main.ts; the validation still demands it.
process.env.CORS_ALLOWED_ORIGINS = 'http://localhost:4200';
