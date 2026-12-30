import { ConflictException, NotFoundException } from '@nestjs/common';
import type { HrPaymentFile } from '@prisma/client';
import { hrRefusal } from '../../../common/auth/hr-office.service';
import type { Named } from '../../hr-setup-list/setup-facts';
import { counted, who } from '../../hr-setup-list/setup-lines';

/** What is said when a payment cannot be recorded or a bank file cannot be made. Never a number of an account. */

export type NamedFile = Pick<HrPaymentFile, 'id' | 'no' | 'ownerOnly'>;
/** The files of the Owner alone are counted apart, so "file 1" can be two files. */
export const fileCalled = ({ no, ownerOnly }: Pick<NamedFile, 'no' | 'ownerOnly'>): string => `${ownerOnly ? 'your own ' : ''}file ${no}`;

/** Said of somebody whose pay was hidden when the Owner made a file with them. Others hear of no file and no number, or they would take it for one of their own. */
export const WITH_THE_OWNER = 'The Owner has made a bank file with this person, so the Owner goes on with this payment.';

const conflict = (code: string, message: string, details?: object) => new ConflictException({ message, code, ...(details && { details }) });

export const runNotFull = () => conflict('RUN_IS_SIMPLE', 'This run belongs to the payroll of before. It is paid as a whole on its own page.');
export const runMoved = (message = 'Payments are recorded only while the run is approved. Load the page again.') => conflict('RUN_STATUS_CHANGED', message);
/** The same for an unknown payment, one of another company, of a run of the Owner's and of somebody whose pay is hidden. */
export const paymentNotFound = () => new NotFoundException('Payment not found.');
export const paymentsChanged = () => conflict('PAYMENTS_CHANGED', 'Somebody else has just changed one of these payments. Nothing was saved. Look at the list again.');
export const totalChanged = () => conflict('RUN_TOTAL_CHANGED', 'The total of these payments is not the one you were shown. Nothing was saved.');
export const filesChanged = () => conflict('FILES_CHANGED', 'Another file was made since you opened this page. Look at it first, or people are paid twice.');
export const paymentsStarted = () =>
  conflict('PAYMENTS_STARTED', 'Somebody in this run was paid, so it can no longer go back to draft. If that was recorded by mistake, say so at the payment first.');

export const withTheBank = () => conflict('WITH_THE_BANK', 'Somebody in this run is with the bank, so it cannot go back to draft until the bank has answered.');
export const paidByBank = () => conflict('PAID_BY_BANK', 'The bank said that it paid this. If the money came back, choose that it came back.');
export const paidByHand = () => conflict('PAID_BY_BANK', 'You said that the bank paid this. It can be taken back as a mistake only once the bank itself says that it did not pay it.');

export const withTheOwner = () => hrRefusal('OWNER_ONLY', WITH_THE_OWNER);
export const ownPayment = () => hrRefusal('OWN_RECORD', 'This is your own salary. Only the Owner changes its payment.');
export const ownInFile = () => hrRefusal('OWN_RECORD', 'Your own salary stands in a file already. Only the Owner puts it into another one.');

export const inAFile = (people: readonly Named[], files: readonly NamedFile[]) =>
  conflict('IN_A_FILE', `${who(people, 'stands', 'stand')} in ${files.map(fileCalled).join(' and ')}. If the bank did not pay them from it, and will not, say so first.`, {
    files: files.map(({ id, no }) => ({ id, no })), people: people.map(({ name }) => name),
  });
export const accountChanged = (people: readonly Named[]) =>
  conflict('ACCOUNT_CHANGED', `${who(people, 'has', 'have')} another bank account than you were shown. Check it, then make the file.`, { people: people.map(({ name }) => name) });
export const fileNotReady = (people: readonly { employeeId: string; name: string; text: string }[]) =>
  conflict('FILE_NOT_READY', `${counted(new Set(people.map(({ employeeId }) => employeeId)).size, 'person', 'people')} cannot stand in the file.`, { people });

/** `seesAccounts`: who has no account is told only to whoever may see the accounts. */
export function accountMissing(people: readonly Named[], way: 'BANK' | 'UPI', seesAccounts: boolean) {
  const what = way === 'BANK' ? 'complete bank account' : 'UPI ID';
  if (!seesAccounts) return conflict('PAY_ACCOUNT_MISSING', `Somebody you chose has no ${what} here. Ask the Owner or HR.`);
  return conflict('PAY_ACCOUNT_MISSING', `${who(people, 'has', 'have')} no ${what} here. Enter it first, or choose how it was really paid.`, { people: people.map(({ name }) => name) });
}
