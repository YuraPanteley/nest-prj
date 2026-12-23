import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The server picks ONE way to confirm a registration (otp or magic_link), as
 * the login confirmation already does. Two flags allowed both at once, so
 * they are replaced by one `confirmation_method` column.
 */
export class RegistrationSettingsSingleMethod1795622000000 implements MigrationInterface {
  name = 'RegistrationSettingsSingleMethod1795622000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "registration_settings"
        ADD COLUMN "confirmation_method" text
    `);

    // Both flags on (the old default) -> otp. Only the link on -> magic_link.
    await queryRunner.query(`
      UPDATE "registration_settings"
      SET "confirmation_method" = CASE
        WHEN "otp_enabled" THEN 'otp'
        WHEN "magic_link_enabled" THEN 'magic_link'
        ELSE NULL
      END
    `);

    await queryRunner.query(`
      ALTER TABLE "registration_settings"
        DROP CONSTRAINT "registration_settings_method_check",
        DROP COLUMN "otp_enabled",
        DROP COLUMN "magic_link_enabled",
        ADD CONSTRAINT "registration_settings_method_value_check"
          CHECK ("confirmation_method" IN ('otp', 'magic_link')),
        -- confirmation without a delivery method makes no sense
        ADD CONSTRAINT "registration_settings_method_check"
          CHECK (NOT "confirmation_required" OR "confirmation_method" IS NOT NULL)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "registration_settings"
        ADD COLUMN "otp_enabled" boolean NOT NULL DEFAULT false,
        ADD COLUMN "magic_link_enabled" boolean NOT NULL DEFAULT false
    `);
    await queryRunner.query(`
      UPDATE "registration_settings"
      SET "otp_enabled" = ("confirmation_method" = 'otp'),
          "magic_link_enabled" = ("confirmation_method" = 'magic_link')
    `);
    await queryRunner.query(`
      ALTER TABLE "registration_settings"
        DROP CONSTRAINT "registration_settings_method_check",
        DROP CONSTRAINT "registration_settings_method_value_check",
        DROP COLUMN "confirmation_method",
        ADD CONSTRAINT "registration_settings_method_check"
          CHECK (NOT "confirmation_required" OR "otp_enabled" OR "magic_link_enabled")
    `);
  }
}
