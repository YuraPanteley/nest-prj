import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { ValidationError } from 'class-validator';

import { InvalidCredentialsException } from '@/modules/auth/exceptions/login.exceptions';
import { LoginCooldownException } from '@/modules/auth/exceptions/login-confirmation.exceptions';
import { RequestValidationException } from '@/core/validation/request-validation.exception';

import { ErrorCode } from '../error-code';
import { toErrorResponse } from '../error-response';

const REQUEST_ID = 'req-12345678';

describe('toErrorResponse', () => {
  it('uses the business code and the text of the exception', () => {
    const result = toErrorResponse(
      new InvalidCredentialsException({
        userId: 'u1',
        reason: 'wrong_password',
      }),
      REQUEST_ID,
    );

    expect(result).toEqual({
      status: 401,
      body: {
        error: {
          code: ErrorCode.InvalidCredentials,
          message: 'Invalid email or password',
        },
        meta: { requestId: REQUEST_ID },
      },
    });
  });

  it('never leaks the audit reason or the user id', () => {
    const { body } = toErrorResponse(
      new InvalidCredentialsException({
        userId: 'u1',
        reason: 'wrong_password',
      }),
      REQUEST_ID,
    );

    expect(JSON.stringify(body)).not.toMatch(/wrong_password|u1/);
  });

  it('puts errorDetails of a business error into error.details', () => {
    const { status, body } = toErrorResponse(
      new LoginCooldownException('u1', 42),
      REQUEST_ID,
    );

    expect(status).toBe(429);
    expect(body.error.code).toBe(ErrorCode.LoginCooldown);
    expect(body.error.details).toEqual({ retryAfterSeconds: 42 });
  });

  it('answers VALIDATION_FAILED with the issues per field', () => {
    const errors = [
      {
        property: 'email',
        constraints: { isEmail: 'email must be an email' },
      },
      {
        property: 'address',
        children: [
          {
            property: 'street',
            constraints: { isString: 'street must be a string' },
          },
        ],
      },
    ] as ValidationError[];

    const { status, body } = toErrorResponse(
      new RequestValidationException(errors),
      REQUEST_ID,
    );

    expect(status).toBe(400);
    expect(body.error).toEqual({
      code: ErrorCode.ValidationFailed,
      message: 'Request validation failed',
      details: {
        issues: [
          {
            code: 'isEmail',
            field: 'email',
            message: 'email must be an email',
          },
          {
            code: 'isString',
            field: 'address.street',
            message: 'street must be a string',
          },
        ],
      },
    });
  });

  it.each([
    [new BadRequestException('bad'), 400, ErrorCode.BadRequest],
    [new ForbiddenException('no'), 403, ErrorCode.Forbidden],
    [new NotFoundException('gone'), 404, ErrorCode.NotFound],
    [
      new ServiceUnavailableException('down'),
      503,
      ErrorCode.ServiceUnavailable,
    ],
    [new ThrottlerException(), 429, ErrorCode.RateLimited],
    [new HttpException('teapot', 418), 418, ErrorCode.BadRequest],
  ])('maps %p to a general code by status', (exception, status, code) => {
    const result = toErrorResponse(exception, REQUEST_ID);

    expect(result.status).toBe(status);
    expect(result.body.error.code).toBe(code);
  });

  it('moves a list of messages of a foreign pipe to details.messages', () => {
    const { body } = toErrorResponse(
      new BadRequestException(['a is wrong', 'b is wrong']),
      REQUEST_ID,
    );

    expect(body.error.details).toEqual({
      messages: ['a is wrong', 'b is wrong'],
    });
  });

  it('answers 4xx of Fastify itself (broken JSON) as the client error', () => {
    const fastifyError = Object.assign(new Error('Unexpected token'), {
      statusCode: 400,
    });

    const { status, body } = toErrorResponse(fastifyError, REQUEST_ID);

    expect(status).toBe(400);
    expect(body.error).toEqual({
      code: ErrorCode.BadRequest,
      message: 'Unexpected token',
    });
  });

  it('hides the text of an unknown error', () => {
    const { status, body } = toErrorResponse(
      new Error('connect ECONNREFUSED 10.0.0.5:5432'),
      REQUEST_ID,
    );

    expect(status).toBe(500);
    expect(body.error).toEqual({
      code: ErrorCode.InternalError,
      message: 'Internal server error',
    });
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
  });

  it('answers 500 for something that is not even an Error', () => {
    expect(toErrorResponse('boom', REQUEST_ID).status).toBe(500);
  });
});
