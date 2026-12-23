import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  LoginChallenge,
  LoginChallengeConsumedReason,
  LoginChallengeMethod,
} from '@/modules/auth/entities/login-challenge.entity';

/** An open attempt read under a row lock. Ages come from the database clock. */
export interface LockedLoginChallenge {
  id: string;
  userId: string;
  method: LoginChallengeMethod;
  ageSeconds: number;
}

interface LockedRow {
  id: string;
  user_id: string;
  method: LoginChallengeMethod;
  age_seconds: number;
}

/**
 * All time comparisons use the database `now()`, never the application clock,
 * so the 60 s pause and the 10 min life do not depend on the server's time.
 */
@Injectable()
export class LoginChallengeRepository {
  constructor(
    @InjectRepository(LoginChallenge)
    private readonly repository: Repository<LoginChallenge>,
  ) {}

  findById(id: string): Promise<LoginChallenge | null> {
    return this.repository.findOneBy({ id });
  }

  /**
   * Seconds since the last send of the user's open attempt, `null` if there
   * is none. No lock: a quick look to refuse an early login before any work.
   */
  async findOpenAgeSeconds(userId: string): Promise<number | null> {
    const rows = await this.repository.query<{ age_seconds: number }[]>(
      `SELECT EXTRACT(EPOCH FROM (now() - last_sent_at))::float8 AS age_seconds
         FROM login_challenges
        WHERE user_id = $1::uuid AND consumed_at IS NULL`,
      [userId],
    );
    return rows[0]?.age_seconds ?? null;
  }

  /**
   * Locks the user row and returns its status (`null` if there is no such
   * user). Every flow that changes a user's attempts takes this lock FIRST,
   * then the attempt's lock, so two flows cannot wait for each other.
   */
  async lockUserStatus(userId: string): Promise<string | null> {
    const rows = await this.repository.query<{ status: string }[]>(
      `SELECT status FROM users WHERE id = $1::uuid FOR UPDATE`,
      [userId],
    );
    return rows[0]?.status ?? null;
  }

  /** Locks the user's open attempt, `null` if there is none. */
  async lockOpenByUserId(userId: string): Promise<LockedLoginChallenge | null> {
    const rows = await this.repository.query<LockedRow[]>(
      `SELECT id, user_id, method,
              EXTRACT(EPOCH FROM (now() - last_sent_at))::float8 AS age_seconds
         FROM login_challenges
        WHERE user_id = $1::uuid AND consumed_at IS NULL
          FOR UPDATE`,
      [userId],
    );
    return toLocked(rows[0]);
  }

  /** Locks an open attempt by its id, `null` if unknown or already closed. */
  async lockOpenById(id: string): Promise<LockedLoginChallenge | null> {
    const rows = await this.repository.query<LockedRow[]>(
      `SELECT id, user_id, method,
              EXTRACT(EPOCH FROM (now() - last_sent_at))::float8 AS age_seconds
         FROM login_challenges
        WHERE id = $1::uuid AND consumed_at IS NULL
          FOR UPDATE`,
      [id],
    );
    return toLocked(rows[0]);
  }

  /** Closes an attempt that a newer one replaces. Its secret stops working. */
  async supersede(id: string): Promise<void> {
    await this.repository.update(
      { id },
      {
        consumedAt: () => 'now()',
        consumedReason: LoginChallengeConsumedReason.Superseded,
      },
    );
  }

  /** A new open attempt, sent "now". Returns its id. */
  async create(data: {
    userId: string;
    method: LoginChallengeMethod;
    codeHash: string | null;
    tokenHash: string | null;
  }): Promise<string> {
    const rows = await this.repository.query<{ id: string }[]>(
      `INSERT INTO login_challenges
         (user_id, method, code_hash, token_hash, last_sent_at)
       VALUES ($1::uuid, $2, $3, $4, now())
       RETURNING id`,
      [data.userId, data.method, data.codeHash, data.tokenHash],
    );
    return rows[0].id;
  }

  /**
   * Resend: new secret in the SAME attempt. The old secret stops working, the
   * wrong-code counter starts again and the life of 10 minutes restarts.
   */
  async reissue(
    id: string,
    secrets: { codeHash: string | null; tokenHash: string | null },
  ): Promise<void> {
    await this.repository.update(
      { id },
      {
        codeHash: secrets.codeHash,
        tokenHash: secrets.tokenHash,
        attempts: 0,
        lastSentAt: () => 'now()',
      },
    );
  }

  /**
   * Checks a 6-digit code against an open, unexpired attempt and counts the
   * try, all in ONE statement:
   * - attempts = attempts + 1 (parallel guesses cannot skip the counter);
   * - right code: the attempt is closed as `confirmed`;
   * - wrong code on the last allowed try: closed as `attempts_exhausted`.
   * Returns `true` for a right code, `false` for a wrong one and `null` if the
   * attempt is not open, has no code (magic link) or is expired. The counter
   * is not touched in the `null` case.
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
      .update(LoginChallenge)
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
        confirmedReason: LoginChallengeConsumedReason.Confirmed,
        exhaustedReason: LoginChallengeConsumedReason.AttemptsExhausted,
      })
      .returning('(consumed_reason = :confirmedReason) AS matched')
      .execute();

    const rows = result.raw as { matched: boolean }[];
    return rows[0]?.matched ?? null;
  }

  /**
   * Atomically closes an open, unexpired attempt as confirmed by its token
   * HMAC and returns the user id. The check and the mark are one statement,
   * so two parallel requests with the same link cannot both succeed.
   * Returns `null` if the token is unknown, already used, replaced or expired.
   */
  async consumeByTokenHash(
    tokenHash: string,
    ttlMinutes: number,
  ): Promise<string | null> {
    const result = await this.repository
      .createQueryBuilder()
      .update(LoginChallenge)
      .set({
        consumedAt: () => 'now()',
        consumedReason: LoginChallengeConsumedReason.Confirmed,
      })
      .where('token_hash = :tokenHash', { tokenHash })
      .andWhere('consumed_at IS NULL')
      .andWhere('last_sent_at > now() - make_interval(mins => :ttl)', {
        ttl: ttlMinutes,
      })
      .returning('user_id')
      .execute();

    const rows = result.raw as { user_id: string }[];
    return rows[0]?.user_id ?? null;
  }
}

function toLocked(row: LockedRow | undefined): LockedLoginChallenge | null {
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    userId: row.user_id,
    method: row.method,
    ageSeconds: Number(row.age_seconds),
  };
}
