-- What the build of the phone app on a registered phone can handle, as it says itself, so that a push about HR goes only to
-- a build that has the HR pages. One new column: phones that are registered already stay empty until their app says it at
-- its next start. Rollback: drop it.

-- AlterTable
ALTER TABLE "device_registrations" ADD COLUMN     "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[];
