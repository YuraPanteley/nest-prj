import type { ConfirmationMethod } from '@/modules/auth/types/registration.types';
import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Single-row table: the only allowed key is `true` (enforced by a CHECK
 * constraint in the migration), so there is exactly one settings record.
 */
@Entity({ name: 'registration_settings' })
export class RegistrationSettings {
  @PrimaryColumn({ type: 'boolean', default: true })
  id: boolean;

  @Column({ name: 'confirmation_required', type: 'boolean' })
  confirmationRequired: boolean;

  /**
   * How the email confirms: the server picks ONE way. `null` only while
   * confirmation is off (a CHECK constraint in the migration).
   */
  @Column({ name: 'confirmation_method', type: 'text', nullable: true })
  confirmationMethod: ConfirmationMethod | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
