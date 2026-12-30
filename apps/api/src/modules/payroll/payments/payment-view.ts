import { type HrBankAttempt, type HrPaymentFile, type PayrollRun, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { isOwnerOrHr, isOwnRecord } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { type AccountLine, accountOn } from '../../employees/bank-accounts';
import { formatDay } from '../pay-lines';
import { newAccounts, type Reviewed } from '../run/accounts';
import { seesOwnersRuns } from '../run/whose-month';
import { money } from '../statutory/pay-view';
import { whyNotInFile } from './bank-file';
import { isMade, LIVE } from './payment-lines';
import type { NamedLine } from './payment-store';
import { fileCalled, WITH_THE_OWNER } from './refusals';
import type { RunPaymentDto } from './run-payments.dto';

/** The payments of a run as one reader sees them. No database here. */

/** By every way in which a login has a staff record: linked to it, named by the Owner, or joined with it in the HR app. The Owner's own counts as nobody's. */
export const isTheirs = (user: RequestUser, { staffLogin, ...employee }: Pick<NamedLine['employee'], 'id' | 'userId' | 'staffLogin'>): boolean =>
  isOwnRecord(user, employee) || (user.role !== RoleName.OWNER && staffLogin?.userId === user.id);

/** In a run of HR: the person stands in a file that the Owner made while their pay was hidden, and is shown again. */
export const isWithOwner = (user: RequestUser, { file }: Pick<NamedLine, 'file'>): boolean => !!file?.ownerOnly && !seesOwnersRuns(user);

export type Reader = { user: RequestUser; seesAccounts: boolean; mayRecord: boolean; mayMakeFile: boolean };
/** What the reader may do about the payments of this run. `all`: every payment of it. */
export function readerOf(user: RequestUser, run: Pick<PayrollRun, 'status' | 'netTotal'>, all: readonly Pick<NamedLine, 'state'>[]): Reader {
  const has = (right: string) => holdsPermission(user.permissions ?? [], right);
  const [seesAccounts, isOpen] = [has('employee:private'), isMade(run, all) && has('payroll:manage') && !user.apiKeyId && !user.supportSessionId];
  return {
    user, seesAccounts, mayRecord: isOpen && (run.status === 'APPROVED' || run.status === 'PAID'), mayMakeFile: isOpen && seesAccounts && run.status === 'APPROVED',
  };
}

/** The newest instruction to the bank about a payment. */
export type BankAsked = Pick<HrBankAttempt, 'state' | 'message' | 'queuedAt' | 'sentAt' | 'answeredAt'>;

const accountDto = (line: AccountLine | null | undefined): RunPaymentDto['account'] =>
  (line?.way === 'BANK' && (line.sealed || line.holder || line.ifsc) ? { id: line.id, holder: line.holder, ending: line.sealed?.hint ?? null, ifsc: line.ifsc } : null);

/** `accounts`: all of the person, none without the right to see them. `reviewed`: null when nobody has reviewed the run. `cameBackFrom`: the account of the newest payment of the person that came back. */
export type AboutAccounts = { accounts: readonly AccountLine[]; today: Date; reviewed: Reviewed | null; cameBackFrom: string | null };

function otherText({ file, bankAccountId }: NamedLine, { accounts, today, reviewed, cameBackFrom }: AboutAccounts): string | null {
  const [bank, upi] = (['BANK', 'UPI'] as const).map((way) => accountOn(accounts, way, today));
  const texts = [
    ...(reviewed ? newAccounts(accounts, reviewed, today).map(({ way }) => `Not the ${way === 'BANK' ? 'bank account' : 'UPI ID'} that the review was about.`) : []),
    ...(file && bank?.id !== bankAccountId ? [`Another account counts now than in ${fileCalled(file)}.`] : []),
    ...(cameBackFrom && [bank?.id, upi?.id].includes(cameBackFrom) ? ['The last payment to this account came back.'] : []),
  ];
  return texts.join(' ') || null;
}

/** `files`: those of which the reader is told. */
export function shownPayment(line: NamedLine, { user, seesAccounts, mayRecord, mayMakeFile }: Reader, files: readonly Pick<HrPaymentFile, 'id' | 'employeeIds'>[], about: AboutAccounts, asked?: BankAsked): Omit<RunPaymentDto, 'givesPayslip'> {
  const { id, employee, amount, state, how, paidOn, reference, undoneOn, reason, fileId, bankAccountId, booksAccountId } = line;
  const { accounts, today } = about;
  const [isOpen, isOwn, withOwner] = [state === 'OPEN', isTheirs(user, employee), isWithOwner(user, line)];
  const now = isOpen && seesAccounts ? accountOn(accounts, 'BANK', today) : null;
  const used = withOwner ? null : accounts.find((account) => account.id === bankAccountId);
  return {
    id, employee: { id: employee.id, name: employee.name, employeeCode: employee.employeeCode }, amount: money(amount), state,
    // What is with the bank is changed by the bank's answer, or by what the Owner says of it.
    mayChange: mayRecord && LIVE.includes(state) && state !== 'SENT' && !isOwn && !withOwner,
    // The amount and the account of whoever makes the file are set by others, but once they stand in a file nobody could tell which one pays them.
    mayPutInFile: mayMakeFile && isOpen && !withOwner && !(isOwn && fileId),
    isOwn, isHidden: employee.payHiddenAt !== null && !isPayHiddenFrom(user, employee),
    how, paidOn: paidOn && formatDay(paidOn), reference, undoneOn: undoneOn && formatDay(undoneOn), reason: isOwnerOrHr(user) ? reason : null,
    inBooks: booksAccountId !== null, fileId: withOwner ? null : fileId, inFiles: files.filter(({ employeeIds }) => employeeIds.includes(employee.id)).map((file) => file.id),
    bank: asked ? { status: asked.state, message: isOwnerOrHr(user) ? asked.message : null, at: (asked.answeredAt ?? asked.sentAt ?? asked.queuedAt).toISOString() } : null,
    account: accountDto(used), accountNow: accountDto(now), upi: (isOpen && seesAccounts ? accountOn(accounts, 'UPI', today) : used)?.upiId ?? null,
    problem: isOpen && seesAccounts ? whyNotInFile(employee.name, now) : null,
    other: withOwner ? WITH_THE_OWNER : isOpen && seesAccounts ? otherText(line, about) : null,
  };
}

/** How many people of a file it does not pay any more. After a mistake somebody still stands in it, by a new payment. */
export const goneFrom = ({ id, employeeIds }: Pick<HrPaymentFile, 'id' | 'employeeIds'>, lines: readonly Pick<NamedLine, 'employeeId' | 'fileId' | 'state'>[]): number =>
  employeeIds.filter((employeeId) => !lines.some((line) => line.employeeId === employeeId && line.fileId === id && line.state !== 'MISTAKE')).length;
