import type { UserStatus } from '@/modules/users/user.entity';

/** Which secrets the email carries, decided by the server settings. */
export type ConfirmationMethod = 'otp' | 'magic_link' | 'otp_and_magic_link';

/** What the API reveals about an account: no hash, no timestamps. */
export interface AccountSummary {
  id: string;
  email: string;
  status: UserStatus;
}

/** Body of 202: a confirmation email was sent (register and resend). */
export interface ConfirmationRequired {
  confirmationRequired: true;
  method: ConfirmationMethod;
  attemptId: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

/** 201 with an `AccountSummary`, or 202 with `ConfirmationRequired`. */
export type RegisterResult = AccountSummary | ConfirmationRequired;
