import { createHmac, randomBytes, randomInt } from 'crypto';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/**
 * Generates confirmation secrets and their HMACs. The database stores only
 * the HMACs, never the code or the token themselves.
 */
@Injectable()
export class RegistrationSecretsService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.key = Buffer.from(
      config.get('REGISTRATION_SECRET_HMAC_KEY'),
      'base64',
    );
  }

  /** 6-digit one-time code, uniformly random, zero-padded. */
  generateCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  /** Magic-link token: 32 random bytes, base64url (43 chars). */
  generateToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /** The code is only 6 digits, so it is bound to the user it was issued to. */
  hashCode(userId: string, code: string): string {
    return this.hmac(`code:${userId}:${code}`);
  }

  /** The token is looked up by its HMAC alone, no user id is included. */
  hashToken(token: string): string {
    return this.hmac(`token:${token}`);
  }

  private hmac(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex');
  }
}
