import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { HrFatherOrHusband } from '@prisma/client';
import { isFullAadhaar } from './employee-secrets';

/** Text from before this list stays until somebody changes it. */
export const GENDERS: readonly string[] = ['Female', 'Male', 'Other'];

/** Saved only at a company with the newer parts of HR: a server from before them cannot read somebody with one of these numbers. */
const NEWER_FIELDS = ['fatherOrHusbandName', 'fatherOrHusband', 'panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4'] as const;

type Sent = Partial<Record<(typeof NEWER_FIELDS)[number], string | null>>;
type Relative = { fatherOrHusbandName: string | null; fatherOrHusband: HrFatherOrHusband | null };

const wrong = (code: string, field: string, message: string) => new BadRequestException({ code, message, details: { field } });

/** What is empty is let through: it saves nothing. */
export function assertNoNewerField(sent: Sent): void {
  if (NEWER_FIELDS.some((field) => sent[field])) throw new ForbiddenException({ message: 'This part of HR is not switched on for your company yet.', code: 'NOT_SWITCHED_ON' });
}

export function assertGender(gender: string | null | undefined, before: string | null): void {
  if (gender && gender !== before && !GENDERS.includes(gender)) throw wrong('GENDER_NOT_LISTED', 'gender', 'Choose Female, Male or Other.');
}

/** Whatever kind of ID is chosen: only the last four digits of an Aadhaar number are kept, in their own field. */
export function assertNoFullAadhaar(idProofNumber: string | null | undefined): void {
  if (idProofNumber && isFullAadhaar(idProofNumber)) {
    throw wrong('AADHAAR_ONLY_LAST_FOUR', 'idProofNumber', 'This looks like an Aadhaar number. Only its last four digits are kept: type them under Aadhaar.');
  }
}

/** The name and whose it is belong together. */
export function assertWholeRelative({ fatherOrHusbandName, fatherOrHusband }: Relative): void {
  if (fatherOrHusbandName && !fatherOrHusband) throw wrong('RELATIVE_NOT_WHOLE', 'fatherOrHusband', 'Choose whether this is the father or the husband.');
  if (fatherOrHusband && !fatherOrHusbandName) throw wrong('RELATIVE_NOT_WHOLE', 'fatherOrHusbandName', 'Type the name, or choose neither.');
}
