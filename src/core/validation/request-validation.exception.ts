import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

/**
 * Thrown by ValidationPipe (see `exceptionFactory` in main.ts). The client
 * gets the same 400 as before: `message` is the list of constraint texts.
 * `fields` holds only the NAMES of the invalid fields (nested ones as
 * `address.street`), never a submitted value; the audit filter logs them.
 */
export class RequestValidationException extends BadRequestException {
  readonly fields: string[];

  constructor(errors: ValidationError[]) {
    super(collectMessages(errors));
    this.fields = [...new Set(collectFields(errors))];
  }
}

export function createRequestValidationException(
  errors: ValidationError[],
): RequestValidationException {
  return new RequestValidationException(errors);
}

function collectMessages(errors: ValidationError[]): string[] {
  return errors.flatMap((error) => [
    ...Object.values(error.constraints ?? {}),
    ...collectMessages(error.children ?? []),
  ]);
}

function collectFields(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => {
    const name = `${prefix}${error.property}`;
    const own = error.constraints ? [name] : [];
    return [...own, ...collectFields(error.children ?? [], `${name}.`)];
  });
}
