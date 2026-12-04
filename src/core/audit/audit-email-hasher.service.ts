import { createHmac } from 'crypto';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/**
 * Turns an email into an irreversible id for the audit log. The same address
 * always gives the same id, so attacks on one address can be matched across
 * records, but the address itself is never written. Without the key the id
 * cannot be checked against a list of guessed addresses.
 */
@Injectable()
export class AuditEmailHasher {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.key = Buffer.from(config.get('AUDIT_EMAIL_HMAC_KEY'), 'base64');
  }

  hash(email: string): string {
    // `John@Example.com ` and `john@example.com` are the same address.
    const normalized = email.trim().toLowerCase();
    return createHmac('sha256', this.key).update(normalized).digest('hex');
  }
}
