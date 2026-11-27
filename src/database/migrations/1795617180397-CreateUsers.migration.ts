import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUsers1795617180397 implements MigrationInterface {
  name = 'CreateUsers1795617180397';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "users" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "email" text NOT NULL,
        "password_hash" text NOT NULL,
        "status" text NOT NULL DEFAULT 'pending',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "users_email_key" UNIQUE ("email"),
        CONSTRAINT "users_email_normalized_check"
          CHECK ("email" = lower(btrim("email")) AND length("email") <= 254),
        CONSTRAINT "users_status_check"
          CHECK ("status" IN ('pending', 'active', 'blocked', 'deleting', 'deleted'))
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "users"`);
  }
}
