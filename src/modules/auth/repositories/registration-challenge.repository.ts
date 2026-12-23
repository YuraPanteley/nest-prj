import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  ChallengeConsumedReason,
  RegistrationChallenge,
} from '@/modules/auth/entities/registration-challenge.entity';

@Injectable()
export class RegistrationChallengeRepository {
  constructor(
    @InjectRepository(RegistrationChallenge)
    private readonly repository: Repository<RegistrationChallenge>,
  ) {}

  findById(id: string): Promise<RegistrationChallenge | null> {
    return this.repository.findOneBy({ id });
  }

  /** The newest challenge of the user (open or closed), `null` if none. */
  findLatestByUserId(userId: string): Promise<RegistrationChallenge | null> {
    return this.repository.findOne({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Checks a 6-digit code against an open, unexpired challenge and counts
   * the attempt, all in ONE statement:
   * - attempts = attempts + 1 (parallel guesses cannot skip the counter);
   * - right code: the challenge is closed as `confirmed`;
   * - wrong code on the last allowed attempt: closed as `attempts_exhausted`.
   * Returns `true` for a right code, `false` for a wrong one and `null` if
   * the challenge is not open or is expired (the counter is not touched).
   */
  async verifyCode(data: {
    challengeId: string;
    codeHash: string;
    ttlMinutes: number;
    maxAttempts: number;
  }): Promise<boolean | null> {
    const { challengeId, codeHash, ttlMinutes, maxAttempts } = data;

    const result = await this.repository
      .createQueryBuilder()
      .update(RegistrationChallenge)
      .set({
        attempts: () => 'attempts + 1',
        consumedAt: () =>
          'CASE WHEN code_hash = :codeHash OR attempts + 1 >= :maxAttempts THEN now() END',
        consumedReason: () =>
          'CASE WHEN code_hash = :codeHash THEN :confirmedReason WHEN attempts + 1 >= :maxAttempts THEN :exhaustedReason END',
      })
      .where('id = :challengeId', { challengeId })
      .andWhere('consumed_at IS NULL')
      .andWhere('code_hash IS NOT NULL')
      .andWhere('last_sent_at > now() - make_interval(mins => :ttl)', {
        ttl: ttlMinutes,
      })
      .setParameters({
        codeHash,
        maxAttempts,
        confirmedReason: ChallengeConsumedReason.Confirmed,
        exhaustedReason: ChallengeConsumedReason.AttemptsExhausted,
      })
      .returning('(consumed_reason = :confirmedReason) AS matched')
      .execute();

    const rows = result.raw as { matched: boolean }[];
    return rows[0]?.matched ?? null;
  }

  /**
   * Atomically marks an open, unexpired challenge as confirmed by its token
   * HMAC and returns the user id. The check and the mark are one statement,
   * so two parallel requests with the same token cannot both succeed.
   * Returns `null` if the token is unknown, already used or expired.
   */
  async consumeByTokenHash(
    tokenHash: string,
    ttlMinutes: number,
  ): Promise<string | null> {
    const result = await this.repository
      .createQueryBuilder()
      .update(RegistrationChallenge)
      .set({
        consumedAt: () => 'now()',
        consumedReason: ChallengeConsumedReason.Confirmed,
      })
      .where('token_hash = :tokenHash', { tokenHash })
      .andWhere('consumed_at IS NULL')
      .andWhere(`last_sent_at > now() - make_interval(mins => :ttl)`, {
        ttl: ttlMinutes,
      })
      .returning('user_id')
      .execute();

    const rows = result.raw as { user_id: string }[];
    return rows[0]?.user_id ?? null;
  }

  /**
   * Replaces the secrets of the user's challenge, resets attempts and the
   * send time. Returns the attempt id, or `null` if the resend is too early
   * (nothing changes).
   *
   * 1. An open challenge is updated if its last send is older than the
   *    cooldown (one UPDATE, so parallel requests cannot both pass).
   * 2. If there is no open challenge (it was confirmed or exhausted), a new
   *    one is inserted, again only if nothing was sent within the cooldown.
   *    `ON CONFLICT DO NOTHING` covers two parallel inserts.
   */
  async reissue(data: {
    userId: string;
    codeHash: string | null;
    tokenHash: string | null;
    cooldownSeconds: number;
  }): Promise<string | null> {
    const { userId, codeHash, tokenHash, cooldownSeconds } = data;

    const updated = await this.repository
      .createQueryBuilder()
      .update(RegistrationChallenge)
      .set({
        codeHash,
        tokenHash,
        attempts: 0,
        lastSentAt: () => 'now()',
      })
      .where('user_id = :userId', { userId })
      .andWhere('consumed_at IS NULL')
      .andWhere('last_sent_at <= now() - make_interval(secs => :cooldown)', {
        cooldown: cooldownSeconds,
      })
      .returning('id')
      .execute();
    const updatedRows = updated.raw as { id: string }[];
    if (updatedRows.length > 0) {
      return updatedRows[0].id;
    }

    const inserted = await this.repository.query<{ id: string }[]>(
      `INSERT INTO registration_challenges
         (user_id, code_hash, token_hash, last_sent_at)
       SELECT $1::uuid, $2, $3, now()
       WHERE NOT EXISTS (
         SELECT 1 FROM registration_challenges
         WHERE user_id = $1::uuid
           AND last_sent_at > now() - make_interval(secs => $4)
       )
       ON CONFLICT (user_id) WHERE consumed_at IS NULL DO NOTHING
       RETURNING id`,
      [userId, codeHash, tokenHash, cooldownSeconds],
    );
    return inserted[0]?.id ?? null;
  }

  create(
    data: Pick<
      RegistrationChallenge,
      'userId' | 'codeHash' | 'tokenHash' | 'lastSentAt'
    >,
  ): Promise<RegistrationChallenge> {
    return this.repository.save(this.repository.create(data));
  }
}
