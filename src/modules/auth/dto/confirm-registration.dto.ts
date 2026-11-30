import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/**
 * Confirm with either a magic-link `token`, or an `attemptId` (returned by
 * register/resend) + the 6-digit `code` from the email.
 */
export class ConfirmRegistrationDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token?: string;

  @ValidateIf((dto: ConfirmRegistrationDto) => dto.token === undefined)
  @IsUUID()
  attemptId?: string;

  @ValidateIf((dto: ConfirmRegistrationDto) => dto.token === undefined)
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code?: string;
}
