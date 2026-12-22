import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

/**
 * Thrown by ValidationPipe (see `exceptionFactory` in main.ts). The client
 * gets the same 400 as before: `message` is the list of constraint texts.
 * `fields` holds only the NAMES of the invalid fields (nested ones as
 * `address.street`), never a submitted value; the audit filter logs them.
 * `issues` adds the constraint texts per field: this is what the client gets
 * in `error.details.issues`.
 */
export class RequestValidationException extends BadRequestException {
  readonly fields: string[];
  readonly issues: ValidationIssue[];

  constructor(errors: ValidationError[]) {
    super(collectMessages(errors));
    this.fields = [...new Set(collectFields(errors))];
    this.issues = collectIssues(errors);
  }
}

export interface ValidationIssue {
  field: string;
  messages: string[];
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

function collectIssues(
  errors: ValidationError[],
  prefix = '',
): ValidationIssue[] {
  return errors.flatMap((error) => {
    const field = `${prefix}${error.property}`;
    const own = error.constraints
      ? [{ field, messages: Object.values(error.constraints) }]
      : [];
    return [...own, ...collectIssues(error.children ?? [], `${field}.`)];
  });
}
