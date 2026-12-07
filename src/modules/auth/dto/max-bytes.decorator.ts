import { registerDecorator, ValidationOptions } from 'class-validator';

/** bcrypt-safe limit from the spec (6.2), checked in UTF-8 bytes. */
export const MAX_PASSWORD_BYTES = 72;

export function MaxBytes(max: number, options?: ValidationOptions) {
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
