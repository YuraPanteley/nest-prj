import { HttpStatus } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

import { ApiException } from '@/core/errors/api-exception';
import { ErrorCode } from '@/core/errors/error-code';

/**
 * Thrown by ValidationPipe (see `exceptionFactory` in configure-app.ts).
 * The client gets VALIDATION_FAILED with `error.details.issues`: one
 * `{ code, field, message }` per broken rule, where `code` is the name of
 * the rule (`isEmail`, `minLength`, ...) and `field` is the name of the
 * field (nested ones as `address.street`). A submitted VALUE is never in it.
 * `fields` holds only the names, for the audit filter.
 */
export class RequestValidationException extends ApiException {
  readonly fields: string[];
  readonly issues: ValidationIssue[];

  constructor(errors: ValidationError[]) {
    const issues = collectIssues(errors);
    super(
      ErrorCode.ValidationFailed,
      HttpStatus.BAD_REQUEST,
      'Request validation failed',
      { details: { issues } },
    );
    this.issues = issues;
    this.fields = [...new Set(issues.map((issue) => issue.field))];
  }
}

export interface ValidationIssue {
  /** The name of the broken rule, e.g. `isEmail`. */
  code: string;
  field: string;
  message: string;
}

export function createRequestValidationException(
  errors: ValidationError[],
): RequestValidationException {
  return new RequestValidationException(errors);
}

function collectIssues(
  errors: ValidationError[],
  prefix = '',
): ValidationIssue[] {
  return errors.flatMap((error) => {
    const field = `${prefix}${error.property}`;
    const own = Object.entries(error.constraints ?? {}).map(
      ([code, message]) => ({ code, field, message }),
    );
    return [...own, ...collectIssues(error.children ?? [], `${field}.`)];
  });
}
