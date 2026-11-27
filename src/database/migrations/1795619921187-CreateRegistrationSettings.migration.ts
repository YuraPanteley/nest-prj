import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRegistrationSettings1795619921187 implements MigrationInterface {
  name = 'CreateRegistrationSettings1795619921187';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "registration_settings" (
        "id" boolean NOT NULL DEFAULT true,
        "confirmation_required" boolean NOT NULL,
        "otp_enabled" boolean NOT NULL DEFAULT false,
        "magic_link_enabled" boolean NOT NULL DEFAULT false,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "registration_settings_pkey" PRIMARY KEY ("id"),
        -- the only allowed key is true, so the table holds a single row
        CONSTRAINT "registration_settings_single_row_check" CHECK ("id"),
        -- confirmation without any delivery method makes no sense
        CONSTRAINT "registration_settings_method_check"
          CHECK (NOT "confirmation_required" OR "otp_enabled" OR "magic_link_enabled")
      )
    `);

    // Safe default: confirmation enabled, both methods available.
    await queryRunner.query(`
      INSERT INTO "registration_settings"
        ("confirmation_required", "otp_enabled", "magic_link_enabled")
      VALUES (true, true, true)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "registration_settings"`);
  }
}
