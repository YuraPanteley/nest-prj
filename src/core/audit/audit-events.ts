type ConfirmationMethod = 'otp' | 'magic_link' | 'otp_and_magic_link';

/** Why a JWT was refused: the categories of the spec, nothing finer. */
export type JwtRejectionReason =
  | 'missing'
  | 'malformed'
  | 'signature'
  | 'expired'
  | 'claims'
  | 'token_use'
  | 'user_inactive';

/**
 * Every audit event and the ONLY fields it may carry. A password, a hash, a
 * code, a token or a request body have no field here, so they cannot be
 * logged by accident: the compiler rejects them. `email` is replaced by `emailHash` on output.
 */
export interface AuditEventMap {
  'registration.succeeded': {
    userId: string;
    email: string;
    status: 'active' | 'pending';
  };
  'registration.failed': {
    email: string;
    reason: 'email_taken' | 'registration_unavailable';
  };

  'confirmation.email_sent': {
    userId: string;
    attemptId: string;
    email: string;
    method: ConfirmationMethod;
  };
  'confirmation.email_failed': {
    userId: string;
    attemptId: string;
    email: string;
    method: ConfirmationMethod;
  };

  'confirmation.succeeded': {
    userId: string;
    method: 'otp' | 'magic_link';
    attemptId?: string;
  };
  'confirmation.failed': {
    method: 'otp' | 'magic_link';
    reason: 'invalid_or_expired' | 'attempts_exhausted';
    attemptId?: string;
  };

  'resend.accepted': { userId: string; attemptId: string; email: string };
  'resend.rejected': {
    email: string;
    reason: 'unknown_or_not_pending' | 'cooldown';
  };

  /**
   * Both tokens were issued. Written after they were made, never for a login
   * that still waits for a second step. Only the user: no token, no cookie.
   */
  'login.succeeded': { userId: string };

  /**
   * The client always gets the same neutral 401; the reason is for the log
   * only. A known user is recorded by `userId`, an unknown email only by its
   * irreversible `emailHash`.
   */
  'login.failed':
    | { userId: string; reason: 'wrong_password' | 'not_active' }
    | { email: string; reason: 'unknown_user' };

  /**
   * Second step of a login (email confirmation). `source` tells whether the
   * email came from the login itself or from resend. Never a code or a link.
   */
  'login.challenge_sent': {
    userId: string;
    attemptId: string;
    email: string;
    method: 'otp' | 'magic_link';
    source: 'login' | 'resend';
  };
  'login.challenge_email_failed': {
    userId: string;
    attemptId: string;
    email: string;
    method: 'otp' | 'magic_link';
    source: 'login' | 'resend';
  };
  /** A login came too early after the previous attempt (60 s pause). */
  'login.challenge_rejected': { userId: string; reason: 'cooldown' };
  /** The second step was passed; the tokens are made right after it. */
  'login.confirmed': {
    userId: string;
    method: 'otp' | 'magic_link';
    attemptId?: string;
  };
  'login.confirmation_failed': {
    method: 'otp' | 'magic_link';
    reason: 'invalid_or_expired' | 'attempts_exhausted';
    attemptId?: string;
  };
  'login.resend_rejected': {
    attemptId: string;
    reason: 'cooldown' | 'unknown_or_closed';
  };

  /**
   * A token was refused. The client gets only a general 401; the category is
   * for the log. `userId` is set only when the signature was already proven
   * right, so it can be trusted.
   */
  'jwt.rejected': { reason: JwtRejectionReason; userId?: string };

  /** The throttler guard refused the request (429). No IP, no body. */
  'request.rate_limited': { method: string; route: string };

  /** Only the NAMES of the invalid fields, never the submitted values. */
  'request.validation_failed': {
    method: string;
    route: string;
    fields: string[];
  };
}

export type AuditEvent = keyof AuditEventMap;

/** An event together with its data, correctly paired (no mixing of types). */
export type AuditRecord = {
  [E in AuditEvent]: { event: E; data: AuditEventMap[E] };
}[AuditEvent];

/**
 * Implemented by exceptions that know how to describe themselves in the audit
 * log. The global filter writes the record, the exception never logs itself.
 */
export interface Auditable {
  toAuditRecord(): AuditRecord;
}

export function isAuditable(error: unknown): error is Auditable {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as Partial<Auditable>).toAuditRecord === 'function'
  );
}
