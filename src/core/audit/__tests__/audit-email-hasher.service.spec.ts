import { randomBytes } from 'crypto';

import { ConfigService } from '@/core/config/config.service';

import { AuditEmailHasher } from '../audit-email-hasher.service';

function createHasher(key = randomBytes(32).toString('base64')) {
  const config = { get: () => key } as unknown as ConfigService;
  return new AuditEmailHasher(config);
}

describe('AuditEmailHasher', () => {
  it('gives the same id for the same address', () => {
    const hasher = createHasher();

    expect(hasher.hash('john@example.com')).toBe(
      hasher.hash('john@example.com'),
    );
  });

  it('treats letter case and surrounding spaces as the same address', () => {
    const hasher = createHasher();

    expect(hasher.hash('  John@Example.COM ')).toBe(
      hasher.hash('john@example.com'),
    );
  });

  it('gives different ids for different addresses', () => {
    const hasher = createHasher();

    expect(hasher.hash('john@example.com')).not.toBe(
      hasher.hash('jane@example.com'),
    );
  });

  it('gives different ids with a different key', () => {
    expect(createHasher().hash('john@example.com')).not.toBe(
      createHasher().hash('john@example.com'),
    );
  });

  it('returns 64 hex characters that do not contain the address', () => {
    const id = createHasher().hash('john@example.com');

    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).not.toContain('john');
  });
});
