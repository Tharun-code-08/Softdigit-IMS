import { HrAccountWay } from '@prisma/client';
import { type AccountLine, accountOn } from '../../employees/bank-accounts';
import { later } from '../statutory/covers';

/**
 * The accounts that the pay of a run goes to. No database here. The day that counts for a run is the one on which its pay is due, or
 * today when that is later.
 */

/** A line can also say that there is no account from its day on. */
const goesSomewhere = ({ sealed, upiId }: AccountLine): boolean => !!sealed || !!upiId;

/** The account number and the UPI ID that hold on a day, the account first. Empty: the person has neither. */
export const accountsOn = (lines: readonly AccountLine[], day: Date): AccountLine[] =>
  Object.values(HrAccountWay).flatMap((way) => accountOn(lines, way, day) ?? []).filter(goesSomewhere);

/** When a run was sent for review, with the company's day of it, and when its pay was due. */
export type Reviewed = { at: Date; on: Date; due: Date };

/** The line that a review was about. One that holds from any day was taken over from the record, so it was there, whenever that was done. */
export const reviewedAccount = (lines: readonly AccountLine[], way: HrAccountWay, { at, on, due }: Reviewed): AccountLine | null =>
  accountOn(lines.filter(({ validFrom, enteredAt }) => !validFrom || enteredAt <= at), way, later(due, on));

/** Which of the accounts of a day are others than those of the last review that had a payslip of the person. */
export const newAccounts = (lines: readonly AccountLine[], reviewed: Reviewed, day: Date): AccountLine[] =>
  accountsOn(lines, day).filter(({ id, way }) => id !== reviewedAccount(lines, way, reviewed)?.id);
