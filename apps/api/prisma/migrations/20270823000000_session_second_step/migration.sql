-- What the two-step check of a sign-in was passed with. One new empty column: older sign-ins stay empty. Rollback: drop it.

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "second_step" VARCHAR(16);
