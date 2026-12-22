import { ApiProperty } from '@nestjs/swagger';

import { ResponseMetaBody } from '@/core/response/envelope-schema';
import { UserStatus } from '@/modules/users/user.entity';

/** Which secrets the email carries, decided by the server settings. */
export type ConfirmationMethod = 'otp' | 'magic_link' | 'otp_and_magic_link';

const CONFIRMATION_METHODS: ConfirmationMethod[] = [
  'otp',
  'magic_link',
  'otp_and_magic_link',
];

/**
 * These are classes (not interfaces) only so that Swagger can describe them;
 * the properties are decorated explicitly because the CLI plugin looks only
 * at *.dto.ts and *.entity.ts files.
 */

/** What the API reveals about an account: no hash, no timestamps. */
export class AccountSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'john@example.com' })
  email: string;

  @ApiProperty({ enum: UserStatus })
  status: UserStatus;
}

/** Body of 202: a confirmation email was sent (register and resend). */
export class ConfirmationRequired {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({
    enum: CONFIRMATION_METHODS,
    description: 'What the email contains: a code, a link or both.',
  })
  method: ConfirmationMethod;

  @ApiProperty({
    format: 'uuid',
    description: 'Send it back with the code to confirm.',
  })
  attemptId: string;

  @ApiProperty({ example: 600, description: 'How long the code/link lives.' })
  expiresInSeconds: number;

  @ApiProperty({ example: 60, description: 'When resend becomes available.' })
  resendAfterSeconds: number;
}

/** 201 with an `AccountSummary`, or 202 with `ConfirmationRequired`. */
export type RegisterResult = AccountSummary | ConfirmationRequired;

/** Shape of every error body: `{ error: { code, message, details? }, meta }`. */
export class ErrorDetailsBody {
  @ApiProperty({
    example: 'AUTH_INVALID_CREDENTIALS',
    description: 'A stable business code: switch on it, not on the message.',
  })
  code: string;

  @ApiProperty({ example: 'Invalid email or password' })
  message: string;

  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Extra facts: `issues` for VALIDATION_FAILED, `retryAfterSeconds` ' +
      'for a cooldown.',
  })
  details?: Record<string, unknown>;
}

export class ErrorBody {
  @ApiProperty({ type: ErrorDetailsBody })
  error: ErrorDetailsBody;

  @ApiProperty({ type: ResponseMetaBody })
  meta: ResponseMetaBody;
}
