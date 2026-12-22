/**
 * Every error code the API can return in `error.code`.
 *
 * A client switches on the code, never on `message` (the text may change or
 * be translated). A code is part of the public contract: do not rename or
 * reuse one, add a new one instead.
 *
 * One code = one meaning for the client, whichever route it comes from: the
 * same `INVALID_CONFIRMATION` answers a wrong code of a registration and of
 * a login.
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
  InvalidCredentials = 'INVALID_CREDENTIALS',
  InvalidToken = 'INVALID_TOKEN',
  /** The password was right, but an email was sent less than 60 s ago. */
  LoginCooldown = 'LOGIN_COOLDOWN',

  // Registration.
  UserAlreadyExists = 'USER_ALREADY_EXISTS',
  RegistrationUnavailable = 'REGISTRATION_UNAVAILABLE',

  // Confirmation by email: registration and login share these.
  InvalidConfirmation = 'INVALID_CONFIRMATION',
  AttemptsExhausted = 'ATTEMPTS_EXHAUSTED',
  ResendCooldown = 'RESEND_COOLDOWN',
  EmailSendFailed = 'EMAIL_SEND_FAILED',
}
