-- HR: more numbers of a person that are sealed. Alone in its migration, because an enum value cannot be used in the
-- transaction that adds it. An older server cannot read a person who has one of them; no server saves one while the switch
-- hr-people is off for the company.
ALTER TYPE "EmployeeSecretKind" ADD VALUE IF NOT EXISTS 'PAN';
ALTER TYPE "EmployeeSecretKind" ADD VALUE IF NOT EXISTS 'UAN';
ALTER TYPE "EmployeeSecretKind" ADD VALUE IF NOT EXISTS 'ESI_NUMBER';
ALTER TYPE "EmployeeSecretKind" ADD VALUE IF NOT EXISTS 'AADHAAR_LAST4';
