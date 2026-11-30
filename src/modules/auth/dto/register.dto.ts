import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

/** bcrypt-safe limit from the spec (6.2), checked in UTF-8 bytes. */
const MAX_PASSWORD_BYTES = 72;

function MaxBytes(max: number, options?: ValidationOptions) {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'maxBytes',
      target: target.constructor,
      propertyName,
      options: {
        message: `${propertyName} must not exceed ${max} bytes in UTF-8`,
        ...options,
      },
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= max,
      },
    });
  };
}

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
