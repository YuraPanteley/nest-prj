import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateLoginChallenges1795621000000 implements MigrationInterface {
  name = 'CreateLoginChallenges1795621000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "login_challenges" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "method" text NOT NULL,
        "code_hash" text,
        "token_hash" text,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_sent_at" timestamptz NOT NULL,
        "consumed_at" timestamptz,
        "consumed_reason" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "login_challenges_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "login_challenges_user_id_fkey"
          FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "login_challenges_token_hash_key" UNIQUE ("token_hash"),
        CONSTRAINT "login_challenges_attempts_check"
          CHECK ("attempts" BETWEEN 0 AND 5),
        CONSTRAINT "login_challenges_method_check"
          CHECK ("method" IN ('otp', 'magic_link')),
        CONSTRAINT "login_challenges_consumed_reason_check"
          CHECK ("consumed_reason" IN ('confirmed', 'attempts_exhausted', 'superseded')),
        CONSTRAINT "login_challenges_secret_matches_method_check"
          CHECK (
            ("method" = 'otp' AND "code_hash" IS NOT NULL AND "token_hash" IS NULL)
            OR
            ("method" = 'magic_link' AND "token_hash" IS NOT NULL AND "code_hash" IS NULL)
          ),
        CONSTRAINT "login_challenges_consumed_pair_check"
          CHECK (("consumed_at" IS NULL) = ("consumed_reason" IS NULL))
      )
    `);

    // At most one open (not consumed) login attempt per user.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "login_challenges_one_open_idx"
        ON "login_challenges" ("user_id")
        WHERE "consumed_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "login_challenges_one_open_idx"`);
    await queryRunner.query(`DROP TABLE "login_challenges"`);
  }
}
