/**
 * Every error code the API can return in `error.code`.
 *
 * A client switches on the code, never on `message` (the text may change or
 * be translated). A code is part of the public contract: do not rename or
 * reuse one, add a new one instead.
 */
export enum ErrorCode {
  // General: taken from the HTTP status when nothing more precise is known.
  BadRequest = 'BAD_REQUEST',
  ValidationFailed = 'VALIDATION_FAILED',
  Unauthorized = 'UNAUTHORIZED',
  Forbidden = 'FORBIDDEN',
  NotFound = 'NOT_FOUND',
  Conflict = 'CONFLICT',
  RateLimited = 'RATE_LIMITED',
  ServiceUnavailable = 'SERVICE_UNAVAILABLE',
  InternalError = 'INTERNAL_ERROR',

  // Login and tokens.
  InvalidCredentials = 'AUTH_INVALID_CREDENTIALS',
  InvalidToken = 'AUTH_INVALID_TOKEN',

  // Login confirmation (the second step of a login).
  LoginConfirmationInvalid = 'LOGIN_CONFIRMATION_INVALID',
  LoginAttemptsExhausted = 'LOGIN_CONFIRMATION_ATTEMPTS_EXHAUSTED',
  LoginCooldown = 'LOGIN_CHALLENGE_COOLDOWN',
  LoginResendTooEarly = 'LOGIN_RESEND_TOO_EARLY',
  LoginResendUnknown = 'LOGIN_RESEND_UNKNOWN',
  LoginEmailNotSent = 'LOGIN_CONFIRMATION_EMAIL_NOT_SENT',

  // Registration and its email confirmation.
  EmailTaken = 'REGISTRATION_EMAIL_TAKEN',
  RegistrationUnavailable = 'REGISTRATION_UNAVAILABLE',
  ConfirmationInvalid = 'REGISTRATION_CONFIRMATION_INVALID',
  ConfirmationAttemptsExhausted = 'REGISTRATION_CONFIRMATION_ATTEMPTS_EXHAUSTED',
  ResendUnknown = 'REGISTRATION_RESEND_UNKNOWN',
  ResendTooEarly = 'REGISTRATION_RESEND_TOO_EARLY',
  ConfirmationEmailNotSent = 'REGISTRATION_CONFIRMATION_EMAIL_NOT_SENT',
}
