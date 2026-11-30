import { ApiProperty } from '@nestjs/swagger';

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

/** Shape of every error body (Nest default). */
export class ErrorBody {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description: 'A text, or a list of texts for validation errors.',
  })
  message: string | string[];

  @ApiProperty({ example: 'Bad Request', required: false })
  error?: string;
}
