import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { MAX_PASSWORD_BYTES, MaxBytes } from './max-bytes.decorator';

export class RegisterDto {
  // Surrounding spaces are not an error: they are trimmed before validation.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  // Password is never trimmed: surrounding spaces are part of it.
  @ApiProperty({
    description:
      'At least 8 characters, at most 72 bytes in UTF-8, with a letter and a digit.',
  })
  @IsString()
  @MinLength(8)
  @MaxBytes(MAX_PASSWORD_BYTES)
  @Matches(/\p{L}/u, { message: 'password must contain at least one letter' })
  @Matches(/\p{Nd}/u, { message: 'password must contain at least one digit' })
  password: string;
}
