import {
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

/** The 6-digit code from the login email, with the attempt it belongs to. */
export class ConfirmLoginOtpDto {
  @IsUUID()
  attemptId: string;

  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code: string;
}

/** The token from the login email link. It travels in the body, not the URL. */
export class ConfirmLoginMagicLinkDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;
}

export class ResendLoginDto {
  @IsUUID()
  attemptId: string;
}
