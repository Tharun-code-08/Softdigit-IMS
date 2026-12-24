-- Codes for the HR pages are counted apart from sign-in: the tries of one person (AuthChallengePurpose), and the codes
-- sent to their mobile (PhoneVerificationPurpose). Alone in its migration, because an enum value cannot be used in the
-- transaction that adds it. An older server looks for its own purposes only, so both values can stay.
ALTER TYPE "AuthChallengePurpose" ADD VALUE IF NOT EXISTS 'HR_ACCESS';
ALTER TYPE "PhoneVerificationPurpose" ADD VALUE IF NOT EXISTS 'HR_ACCESS';
