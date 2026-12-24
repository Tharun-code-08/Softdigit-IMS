-- The HR pages open only for a login that is proven to be the person's own. Proven: a new password chosen through a mail
-- from us (login_proven_at), for the address the login has now (login_proven_for). And two-step that was turned on in a
-- sign-in opened with that password (mfa_own_since). password_set_at names the password a sign-in, or its second step,
-- was opened with. Empty: not known, as for everything from before. Idempotent.
--
-- Rollback: drop the five columns. When the older server ran with them in place, empty login_proven_at for everybody
-- after going forward again.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "login_proven_at" TIMESTAMPTZ(6);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "login_proven_for" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "mfa_own_since" TIMESTAMPTZ(6);
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "password_set_at" TIMESTAMPTZ(6);
ALTER TABLE "auth_challenges" ADD COLUMN IF NOT EXISTS "password_set_at" TIMESTAMPTZ(6);
