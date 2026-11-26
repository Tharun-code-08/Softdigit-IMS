-- Mobile roadmap A4: a sign-in for a number no account uses stores a placeholder code row (no
-- user, provider "none", nothing sent, never verifies), so limits, expiry and wrong-code answers
-- are the same for every number and nobody can find out which numbers have accounts.
-- Backup: none needed (drops a NOT NULL only).
-- Rollback:
--   DELETE FROM phone_verifications WHERE user_id IS NULL;
--   ALTER TABLE phone_verifications ALTER COLUMN user_id SET NOT NULL;

-- AlterTable
ALTER TABLE "phone_verifications" ALTER COLUMN "user_id" DROP NOT NULL;
