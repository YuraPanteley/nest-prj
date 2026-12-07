import { Logger } from '@nestjs/common';

import { runWithRequestContext } from '@/core/app/request-context';

import { AuditEmailHasher } from '../audit-email-hasher.service';
import { AuditLogService } from '../audit-log.service';

describe('AuditLogService', () => {
  let service: AuditLogService;
  let hasher: { hash: jest.Mock };
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  /** The JSON record of the n-th call of the given logger method. */
  function recordOf(spy: jest.SpyInstance, call = 0): Record<string, unknown> {
    const args = spy.mock.calls[call] as unknown[];
    return JSON.parse(String(args[0])) as Record<string, unknown>;
  }

  beforeEach(() => {
    hasher = { hash: jest.fn().mockReturnValue('hashed-email') };
    service = new AuditLogService(hasher as unknown as AuditEmailHasher);
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('writes the email only as a hash, never the address', () => {
    service.log('registration.failed', {
      email: 'john@example.com',
      reason: 'email_taken',
    });

    const record = recordOf(warnSpy);
    expect(hasher.hash).toHaveBeenCalledWith('john@example.com');
    expect(record.emailHash).toBe('hashed-email');
    expect(record).not.toHaveProperty('email');
    expect(JSON.stringify(record)).not.toContain('john');
  });

  it('adds no emailHash to an event without an email', () => {
    service.log('confirmation.succeeded', { userId: 'u1', method: 'otp' });

    expect(hasher.hash).not.toHaveBeenCalled();
    expect(recordOf(logSpy)).not.toHaveProperty('emailHash');
  });

  it('adds the time as an ISO 8601 string', () => {
    service.log('confirmation.succeeded', { userId: 'u1', method: 'otp' });

    const { ts } = recordOf(logSpy);
    expect(new Date(String(ts)).toISOString()).toBe(ts);
  });

  it('adds the id of the current request', () => {
    runWithRequestContext({ requestId: 'req-12345678' }, () => {
      service.log('confirmation.succeeded', { userId: 'u1', method: 'otp' });
    });

    expect(recordOf(logSpy).requestId).toBe('req-12345678');
  });

  it('writes no requestId outside of a request', () => {
    service.log('confirmation.succeeded', { userId: 'u1', method: 'otp' });

    expect(recordOf(logSpy)).not.toHaveProperty('requestId');
  });

  it('logs failures as warnings and the rest as info', () => {
    service.log('confirmation.failed', {
      method: 'otp',
      reason: 'invalid_or_expired',
    });
    service.log('confirmation.succeeded', { userId: 'u1', method: 'otp' });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledTimes(1);
  });
});
