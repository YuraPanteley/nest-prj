import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** What the login email carries. One method per attempt, set by the server. */
export type LoginChallengeMethod = 'otp' | 'magic_link';

export enum LoginChallengeConsumedReason {
  Confirmed = 'confirmed',
  AttemptsExhausted = 'attempts_exhausted',
  /** A newer login attempt replaced this one. */
  Superseded = 'superseded',
}

/**
 * The second step of a login: one email-confirmation attempt for an active
 * user who already proved the password. Only HMACs of the code and the
 * magic-link token are stored. Expiry is not a column: it is `lastSentAt` +
 * 10 minutes. The foreign key to `users` (ON DELETE CASCADE) and the "one open
 * challenge per user" index live in the migration.
 */
@Entity({ name: 'login_challenges' })
export class LoginChallenge {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'text' })
  method: LoginChallengeMethod;

  @Column({ name: 'code_hash', type: 'text', nullable: true })
  codeHash: string | null;

  @Column({ name: 'token_hash', type: 'text', nullable: true, unique: true })
  tokenHash: string | null;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ name: 'last_sent_at', type: 'timestamptz' })
  lastSentAt: Date;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt: Date | null;

  @Column({ name: 'consumed_reason', type: 'text', nullable: true })
  consumedReason: LoginChallengeConsumedReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
