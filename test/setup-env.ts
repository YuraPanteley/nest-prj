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
