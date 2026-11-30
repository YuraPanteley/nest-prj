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

  @Column({ name: 'otp_enabled', type: 'boolean', default: false })
  otpEnabled: boolean;

  @Column({ name: 'magic_link_enabled', type: 'boolean', default: false })
  magicLinkEnabled: boolean;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
