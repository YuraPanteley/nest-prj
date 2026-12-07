import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { MAX_PASSWORD_BYTES, MaxBytes } from './max-bytes.decorator';

/**
 * Only the shape is checked, before the expensive password hash. The password
 * rules of registration (length, letter, digit) are NOT applied here: they
 * would tell an attacker the password policy, and an older account may have
 * a password that does not follow them. A wrong password is simply a 401.
 */
export class LoginDto {
  // Surrounding spaces are not an error: they are trimmed before validation.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  // Never trimmed: surrounding spaces are part of the password. The byte
  // limit keeps a huge body away from the hash function.
  @ApiProperty({ description: 'At most 72 bytes in UTF-8.' })
  @IsString()
  @IsNotEmpty()
  @MaxBytes(MAX_PASSWORD_BYTES)
  password: string;
}
