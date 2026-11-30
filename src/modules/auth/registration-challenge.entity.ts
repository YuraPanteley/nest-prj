import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

export enum ChallengeConsumedReason {
  Confirmed = 'confirmed',
  AttemptsExhausted = 'attempts_exhausted',
}

/**
 * One email-confirmation attempt for a pending user. Only HMACs of the code
 * and the magic-link token are stored. Expiry is not a column: it is
 * `lastSentAt` + 10 minutes. The foreign key to `users` (ON DELETE CASCADE)
 * and the "one open challenge per user" index live in the migration.
 */
@Entity({ name: 'registration_challenges' })
export class RegistrationChallenge {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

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

  @Column({
    name: 'consumed_reason',
    type: 'text',
    nullable: true,
  })
  consumedReason: ChallengeConsumedReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
