-- A free trial can be claimed with a verified Google account instead of a verified phone
-- (no SMS provider yet). One trial per Google account: google_subject is unique, as phone is.
-- Every claim names at least one proof.
--
-- Rollback (only while no Google claims exist):
--   ALTER TABLE trial_claims DROP CONSTRAINT IF EXISTS trial_claims_has_proof;
--   DROP INDEX IF EXISTS trial_claims_google_subject_key;
--   ALTER TABLE trial_claims DROP COLUMN IF EXISTS google_subject;
--   ALTER TABLE trial_claims ALTER COLUMN phone_e164 SET NOT NULL;

ALTER TABLE trial_claims ALTER COLUMN phone_e164 DROP NOT NULL;
ALTER TABLE trial_claims ADD COLUMN IF NOT EXISTS google_subject VARCHAR(255);
CREATE UNIQUE INDEX IF NOT EXISTS trial_claims_google_subject_key ON trial_claims (google_subject);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trial_claims_has_proof') THEN
    ALTER TABLE trial_claims ADD CONSTRAINT trial_claims_has_proof CHECK (phone_e164 IS NOT NULL OR google_subject IS NOT NULL);
  END IF;
END $$;
