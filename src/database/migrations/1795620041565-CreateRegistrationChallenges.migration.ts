import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRegistrationChallenges1795620041565 implements MigrationInterface {
  name = 'CreateRegistrationChallenges1795620041565';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "registration_challenges" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "code_hash" text,
        "token_hash" text,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_sent_at" timestamptz NOT NULL,
        "consumed_at" timestamptz,
        "consumed_reason" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "registration_challenges_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "registration_challenges_user_id_fkey"
          FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "registration_challenges_token_hash_key" UNIQUE ("token_hash"),
        CONSTRAINT "registration_challenges_attempts_check"
          CHECK ("attempts" BETWEEN 0 AND 5),
        CONSTRAINT "registration_challenges_consumed_reason_check"
          CHECK ("consumed_reason" IN ('confirmed', 'attempts_exhausted')),
        CONSTRAINT "registration_challenges_method_check"
          CHECK ("code_hash" IS NOT NULL OR "token_hash" IS NOT NULL),
        CONSTRAINT "registration_challenges_consumed_pair_check"
          CHECK (("consumed_at" IS NULL) = ("consumed_reason" IS NULL))
      )
    `);

    // At most one open (not consumed) challenge per user.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "registration_challenges_one_open_idx"
        ON "registration_challenges" ("user_id")
        WHERE "consumed_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "registration_challenges_one_open_idx"`,
    );
    await queryRunner.query(`DROP TABLE "registration_challenges"`);
  }
}
