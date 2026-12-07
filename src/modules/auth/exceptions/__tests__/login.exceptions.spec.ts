import { isAuditable } from '@/core/audit/audit-events';

import {
  INVALID_CREDENTIALS,
  InvalidCredentialsException,
} from '../login.exceptions';

describe('InvalidCredentialsException', () => {
  const failures = [
    { email: 'nobody@example.com', reason: 'unknown_user' },
    { userId: 'u1', reason: 'wrong_password' },
    { userId: 'u1', reason: 'not_active' },
  ] as const;

  it.each(failures)('answers the same 401 for %j', (failure) => {
    const exception = new InvalidCredentialsException(failure);

    expect(exception.getStatus()).toBe(401);
    expect(exception.getResponse()).toEqual({
      statusCode: 401,
      message: INVALID_CREDENTIALS,
      error: 'Unauthorized',
    });
  });

  it('never puts the reason, the user id or the email into the response', () => {
    for (const failure of failures) {
      const body = JSON.stringify(
        new InvalidCredentialsException(failure).getResponse(),
      );

      expect(body).not.toMatch(/unknown_user|wrong_password|not_active/);
      expect(body).not.toContain('u1');
      expect(body).not.toContain('nobody');
    }
  });

  it.each(failures)('describes itself for the audit log: %j', (failure) => {
    const exception = new InvalidCredentialsException(failure);

    expect(isAuditable(exception)).toBe(true);
    expect(exception.toAuditRecord()).toEqual({
      event: 'login.failed',
      data: failure,
    });
  });
});
