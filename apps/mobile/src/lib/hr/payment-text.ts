import { paise, sumOf } from '@/lib/hr/amounts';
import { stampText } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import type { PaidHow } from '@/lib/hr/pay-types';
import { isOtherRun, people, rupees } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import type { FullRun, PaymentAccount, PaymentFile, PaymentState, RunPayment, RunPayments } from '@/lib/hr/run-types';
import type { StatusName } from '@/lib/hr/status-words';

/** Who is paid from an approved run, and by what. The website's features/hr/payroll/payments. What is sent stands in payment-requests. */

export const HOW: Record<PaidHow, string> = { BANK: 'Bank transfer', UPI: 'UPI', CHEQUE: 'Cheque', CASH: 'Cash' };
export const PAYMENT_STATE: Record<PaymentState, StatusName> = { OPEN: 'pay-open', HELD: 'pay-held', SENT: 'pay-sent', PAID: 'pay-paid', CAME_BACK: 'pay-came-back', MISTAKE: 'pay-mistake' };
export const ONLY_HR_READS = 'Only the Owner and HR can read this.';

/** What these payments come to, as the server writes an amount. */
export const togetherOf = (payments: readonly Pick<RunPayment, 'amount'>[]) => sumOf(payments.map(({ amount }) => amount));
/** "3 people, ₹23,956" */
export const countText = (payments: readonly Pick<RunPayment, 'amount'>[]) => `${people(payments.length)}, ${rupees(togetherOf(payments))}`;
const isIn = (state: PaymentState) => (payment: Pick<RunPayment, 'state'>) => payment.state === state;
export const isOpen = isIn('OPEN');

// Accounts.

export const accountText = ({ ending, ifsc }: Pick<PaymentAccount, 'ending' | 'ifsc'>) => `ending ${ending}, ${ifsc}`;
/** The file pays to one account, and another one counts today. */
export const isOtherAccount = ({ fileId, account, accountNow }: Pick<RunPayment, 'fileId' | 'account' | 'accountNow'>) => fileId !== null && !!account && !!accountNow && account.id !== accountNow.id;
export const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// Names.

const MOST_NAMES = 5;
/** "Asha Rao, Bala Kumar and Devi Nair", and of many the first five. */
export function named(names: readonly string[]): string {
  if (names.length > MOST_NAMES) return `${names.slice(0, MOST_NAMES).join(', ')} and ${names.length - MOST_NAMES} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}
/** The names of these people, with the employee number behind a name that somebody else of all who are `shown` has too. */
export function namesApart(some: readonly PersonRef[], shown: readonly PersonRef[]): string[] {
  const idsOf = new Map<string, Set<string>>();
  for (const { id, name } of [...some, ...shown]) idsOf.set(name, (idsOf.get(name) ?? new Set<string>()).add(id));
  return some.map(({ name, employeeCode }) => ((idsOf.get(name)?.size ?? 0) > 1 ? `${name} (${employeeCode})` : name));
}

// The bank files.

/** The files that people who are still to be paid stand in, each once, with who stands there. `paidBy`: the one that has just paid them. */
export function filesOf(payments: readonly Pick<RunPayment, 'state' | 'fileId' | 'employee'>[], paidBy: string | null = null): { id: string; names: string[] }[] {
  const open = payments.filter(({ state, fileId }) => state === 'OPEN' && fileId !== paidBy);
  const ids = [...new Set(open.flatMap(({ fileId }) => fileId ?? []))];
  return ids.map((id) => ({ id, names: open.filter(({ fileId }) => fileId === id).map(({ employee }) => employee.name) }));
}
type FileRef = Pick<PaymentFile, 'id' | 'no' | 'own'>;
/** Those of the Owner alone have numbers of their own, so "file 1" can be two files. */
export function fileName(files: readonly FileRef[], id: string): string {
  const file = files.find((one) => one.id === id);
  return file ? `${file.own ? 'your own ' : ''}file ${file.no}` : 'another file';
}
/** What somebody has to say before a person leaves a file. Otherwise the file can still be uploaded, and the person is paid twice. */
export const notPaidText = (names: readonly string[], file: string) => `The bank did not pay ${named(names)} from ${file}, and will not. The file was never uploaded, or the bank refused this payment.`;
export const SAY_FIRST = 'Say first what the bank did with the file.';
/** `said`: the files of which somebody has said it, also those of people who are not meant any more. */
export const isSaid = (files: readonly { id: string }[], said: readonly string[]) => files.every(({ id }) => said.includes(id));

/** The number that the next file has. Two presses with the same number never make two files. */
export const nextFileNo = (files: readonly FileRef[], own: boolean) => Math.max(0, ...files.filter((file) => file.own === own).map(({ no }) => no)) + 1;

const FORMATS: Record<string, string> = { xlsx: 'Excel', csv: 'CSV' };
/** "File 1, Excel, made by Meena Iyer, 4 Feb 2027, 10:14. 2 people, ₹16,598." */
export const madeText = ({ no, own, format, by, at, people: count, total }: PaymentFile) =>
  `${own ? 'Your own file' : 'File'} ${no}, ${FORMATS[format] ?? format}, made by ${by}, ${stampText(at)}.${count !== null ? ` ${people(count)}, ${rupees(total)}.` : ''}`;
/** Of a file that could still be uploaded although it does not pay everybody any more. */
export const goneText = ({ gone }: Pick<PaymentFile, 'gone'>) => (gone > 0 ? `${gone} of these people ${gone === 1 ? 'is' : 'are'} not paid by this file any more. If it was not uploaded yet, do not upload it.` : null);
/** What the folded list of the files says. */
export function filesSummary(files: readonly PaymentFile[]): string {
  const old = files.filter(({ gone }) => gone > 0).map(({ id }) => fileName(files, id));
  return old.length > 0 ? `${capital(named(old))} ${old.length === 1 ? 'does' : 'do'} not pay everybody any more.` : 'Nobody is marked as paid by a file alone.';
}

type FileOfRun = Pick<FullRun, 'id' | 'type' | 'month'>;
/** What tells the files of a month apart: nothing for the monthly run. */
const kindInName = ({ id, type }: FileOfRun) => (isOtherRun({ type }) ? `-${(type ?? '').toLowerCase()}-${id.slice(0, 4)}` : '');
/** The name of a bank file when that of the server cannot be read. Many of them lie in one folder, and the wrong one pays somebody twice. */
export const savedNameOf = (run: FileOfRun, { no, own, format }: { no: number; own: boolean; format: string }) => `salaries-${run.month}${kindInName(run)}${own ? '-own' : ''}-file-${no}.${format}`;
/** Of a file with everybody of a run: which run it is, and whether pay stands in it that only the Owner sees. Not each file of a month is for others. */
export const markInName = (run: FileOfRun & Pick<FullRun, 'ownerOnly' | 'hiddenSinceCount'>, isOwner: boolean) =>
  `${kindInName(run)}${run.ownerOnly ? '-own' : isOwner && run.hiddenSinceCount ? '-with-hidden-pay' : ''}`;
/** The salaries of a paid run, when the name of the server cannot be read. */
export const exportNameOf = (run: Parameters<typeof markInName>[0], isOwner: boolean) => `payroll-${run.month}${markInName(run, isOwner)}.csv`;

// Who stands in a new file.

/** People whose pay the Owner has hidden stand in files of their own. */
export type FileGroup = 'SHOWN' | 'HIDDEN';
/** `isMixed`: the Owner has to say first which of them the file is for. In the Owner's own run all of them stand together. */
export function groupsOf(payments: readonly Pick<RunPayment, 'isHidden'>[], isOwnRun: boolean): { isMixed: boolean; shown: number; hidden: number } {
  const hidden = payments.filter(({ isHidden }) => isHidden).length;
  return { isMixed: !isOwnRun && hidden > 0 && hidden < payments.length, shown: payments.length - hidden, hidden };
}
export type NotReady = { employeeId: string; name: string; text: string };
export const NO_ACCOUNT = 'There is no bank account to use.';
/** Who stands in the file, and who does not and why. `refused`: what the server said once it had opened the numbers. */
export function inNewFile(payments: readonly RunPayment[], { group, refused }: { group: FileGroup | '' | null; refused: readonly NotReady[] }): { lines: RunPayment[]; without: NotReady[] } {
  const ofGroup = payments.filter(({ isHidden }) => group === null || (group !== '' && isHidden === (group === 'HIDDEN')));
  const lines: RunPayment[] = [];
  const without: NotReady[] = [];
  for (const payment of ofGroup) {
    const { employee: { id, name }, problem, accountNow } = payment;
    const said = refused.find(({ employeeId }) => employeeId === id)?.text;
    if (problem === null && accountNow && said === undefined) lines.push(payment);
    else without.push({ employeeId: id, name, text: problem ?? said ?? NO_ACCOUNT });
  }
  return { lines, without };
}
/** Whose account somebody has to check with the person first: it is another one than they may think. */
export const toCheck = (lines: readonly RunPayment[]) => lines.filter((line) => line.other !== null || isOtherAccount(line));
/** "File 1 pays to the account ending 6781, HDFC0000123. This one pays to the account ending 4321, HDFC0000123." */
export function checkText(line: RunPayment, files: readonly FileRef[]): string {
  const { other, fileId, account, accountNow } = line;
  const both = isOtherAccount(line) && fileId && account && accountNow ? `${capital(fileName(files, fileId))} pays to the account ${accountText(account)}. This one pays to the account ${accountText(accountNow)}.` : '';
  return [other, both].filter(Boolean).join(' ');
}
/** What has to be done before the file can be made. Empty: nothing. */
export function whyNoFile({ group, lines, isSaid: hasSaid, hasAsked }: { group: FileGroup | '' | null; lines: readonly RunPayment[]; isSaid: boolean; hasAsked: boolean }): string {
  if (group === '') return 'Choose the people first.';
  if (lines.length === 0) return 'Nobody can stand in the file.';
  if (!hasSaid) return SAY_FIRST;
  return toCheck(lines).length > 0 && !hasAsked ? 'Check the accounts first.' : '';
}

/** What was made, for the comparison at the bank. */
export type MadeFile = { no: number; own: boolean; lines: readonly RunPayment[] };
/**
 * What the other files of the run mean once a new one is made. `filesNow`: as they are after it. `same`: those that hold somebody of the
 * new one. `old`: those that somebody else is not paid by any more. `isApart`: each of them still has to be uploaded, which is said only when it is
 * sure of each of them: a file with somebody hidden in it does not say how many people it has.
 */
export function besideFile({ no, own, lines }: MadeFile, filesNow: readonly PaymentFile[]): { same: { id: string; names: string[] }[]; old: string[]; isApart: boolean } {
  const thisOne = filesNow.find((file) => file.own === own && file.no === no);
  const others = filesNow.filter((file) => file !== thisOne);
  const inBoth = [...new Set(lines.flatMap(({ inFiles }) => inFiles))].filter((id) => id !== thisOne?.id);
  const old = others.filter(({ id, gone }) => gone > 0 && !inBoth.includes(id)).map(({ id }) => id);
  const isApart = thisOne !== undefined && others.length > 0 && inBoth.length === 0 && others.every(({ people: count, gone }) => count !== null && gone === 0);
  return { same: inBoth.map((id) => ({ id, names: lines.filter(({ inFiles }) => inFiles.includes(id)).map(({ employee }) => employee.name) })), old, isApart };
}

// One payment, and the list of them.

/** What stands below a name in the list. */
export type PaymentLine = { tone: 'plain' | 'muted' | 'warning' | 'problem'; text: string };
/** Where the money of somebody who is still to be paid goes, and what is wrong with it. */
export function openLines(payment: RunPayment, files: readonly FileRef[]): PaymentLine[] {
  const { account, accountNow, upi, problem, fileId, other, bank } = payment;
  const lines: PaymentLine[] = [];
  if (problem) lines.push({ tone: 'problem', text: problem });
  else if (accountNow) lines.push({ tone: 'plain', text: capital(accountText(accountNow)) });
  if (upi) lines.push({ tone: 'muted', text: `UPI ${upi}` });
  if (fileId) lines.push({ tone: 'plain', text: `Stands in ${fileName(files, fileId)}${account && account.id !== accountNow?.id ? `, which pays to the account ${accountText(account)}` : ''}` });
  if (other) lines.push({ tone: 'warning', text: other });
  if (bank?.status === 'REJECTED' || bank?.status === 'RETURNED') lines.push({ tone: 'problem', text: `The bank did not pay it${bank.message ? `: ${bank.message}` : '.'}` });
  return lines;
}
/** How it was paid, and what came after. */
export function madeLines({ state, how, paidOn, reference, undoneOn, reason, fileId, account, upi, bank }: RunPayment, files: readonly FileRef[]): PaymentLine[] {
  const lines: PaymentLine[] = [];
  const to = how === 'UPI' ? (upi ? ` to ${upi}` : '') : account?.ending ? ` to the account ending ${account.ending}` : '';
  if (how) lines.push({ tone: 'plain', text: `${fileId ? `By ${fileName(files, fileId)}` : HOW[how]}${to}${paidOn ? `, ${formatDate(paidOn)}` : ''}` });
  if (reference) lines.push({ tone: 'muted', text: `Reference: ${reference}` });
  if (undoneOn) lines.push({ tone: 'plain', text: `${state === 'CAME_BACK' ? 'Came back on' : 'Noticed on'} ${formatDate(undoneOn)}` });
  if (reason) lines.push({ tone: 'muted', text: reason });
  if (state === 'SENT' && account?.ending) lines.push({ tone: 'plain', text: `To the account ending ${account.ending}` });
  if (state === 'SENT' && bank?.status === 'AWAITING_APPROVAL') lines.push({ tone: 'plain', text: "Approve it in your bank's own internet banking." });
  if (bank?.message && (state === 'SENT' || state === 'PAID' || state === 'CAME_BACK')) lines.push({ tone: 'warning', text: bank.message });
  return lines;
}

/** What can be done with one payment. CAME_BACK: the bank gave the money back. MISTAKE: it was never sent. */
export type PaymentStep = 'hold' | 'release' | 'CAME_BACK' | 'MISTAKE';
export const STEP_LABEL: Record<PaymentStep, string> = { hold: 'Hold this salary', release: 'Release it', CAME_BACK: 'It came back', MISTAKE: 'Recorded by mistake' };
export const STEP_WORDS: Record<PaymentStep, { title: string; text: string; button: string; done: (name: string) => string }> = {
  hold: { title: 'Hold this salary?', text: 'The payslip stays as it is. The money waits until somebody releases it.', button: 'Hold the salary', done: (name) => `The salary of ${name} is held` },
  release: { title: 'Release this salary?', text: 'The person is then to be paid again.', button: 'Release it', done: (name) => `The salary of ${name} is to be paid` },
  CAME_BACK: { title: 'The payment came back?', text: 'The bank gave the money back. The person is then to be paid again, so check the account first.', button: 'It came back', done: (name) => `${name} is to be paid again` },
  MISTAKE: { title: 'Recorded by mistake?', text: 'Only when no money was sent. The person is then to be paid again.', button: 'It was a mistake', done: (name) => `${name} is to be paid again` },
};
/** What this person may do with the payments now: the answer of the server, and nothing once the plan has ended or the list is old. */
export type MayPay = { mayRecord: boolean; mayMakeFile: boolean };
export function stepsOf({ state, mayChange }: Pick<RunPayment, 'state' | 'mayChange'>, { mayRecord }: MayPay): PaymentStep[] {
  if (!mayRecord || !mayChange) return [];
  return state === 'OPEN' ? ['hold'] : state === 'HELD' ? ['release'] : state === 'PAID' ? ['CAME_BACK', 'MISTAKE'] : [];
}

export const canTick = (payment: RunPayment, { mayRecord, mayMakeFile }: MayPay) => isOpen(payment) && ((mayRecord && payment.mayChange) || (mayMakeFile && payment.mayPutInFile));
/**
 * Whom the buttons are about: of everybody, also those whom a search leaves out. Somebody else may have paid or held one of them since it was
 * ticked, and the own payment can stand in a file although only the Owner records it.
 */
export function chosenOf(payments: readonly RunPayment[], ticked: ReadonlySet<string>, may: MayPay): { chosen: RunPayment[]; toRecord: RunPayment[]; toFile: RunPayment[]; words: string } {
  const chosen = payments.filter((payment) => ticked.has(payment.id) && canTick(payment, may));
  const toRecord = may.mayRecord ? chosen.filter(({ mayChange }) => mayChange) : [];
  const hasOwn = may.mayRecord && chosen.some(({ isOwn, mayChange }) => isOwn && !mayChange);
  return {
    chosen, toRecord, toFile: may.mayMakeFile ? chosen.filter(({ mayPutInFile }) => mayPutInFile) : [],
    words: chosen.length === 0 ? 'Tick the people first.' : [countText(chosen), ...(hasOwn ? ['The Owner records your own payment.'] : [])].join('. '),
  };
}

const SHOW_NAMES = ['open', 'look', 'held', 'sent', 'paid', 'undone'] as const;
export type PaymentShow = (typeof SHOW_NAMES)[number];
const SHOWS: Record<PaymentShow, { label: string; has: (payment: RunPayment) => boolean }> = {
  open: { label: 'Still to pay', has: isOpen },
  look: { label: 'To look at', has: (payment) => isOpen(payment) && (payment.problem !== null || payment.other !== null) },
  held: { label: 'Held', has: isIn('HELD') },
  sent: { label: 'With the bank', has: isIn('SENT') },
  paid: { label: 'Paid', has: isIn('PAID') },
  undone: { label: 'Came back or a mistake', has: ({ state }) => state === 'CAME_BACK' || state === 'MISTAKE' },
};
/** Those that find somebody, each with how many, and the one that is open. None while all payments stand alike. */
export function paymentChips(payments: readonly RunPayment[], show: PaymentShow | ''): { value: PaymentShow | ''; label: string }[] {
  const chips = SHOW_NAMES.map((value) => ({ value, count: payments.filter(SHOWS[value].has).length })).filter(({ value, count }) => count > 0 || value === show);
  if (chips.every(({ count }) => count === payments.length)) return [];
  return [{ value: '', label: 'Everybody' }, ...chips.map(({ value, count }) => ({ value, label: count > 0 ? `${SHOWS[value].label} (${count})` : SHOWS[value].label }))];
}
export const paymentShowOf = (chosen: string): PaymentShow | '' => SHOW_NAMES.find((name) => name === chosen) ?? '';

export type PaymentRow = { row: 'title'; id: string; title: string } | { row: 'payment'; id: string; payment: RunPayment };
/** '': as the server sends them, by name. */
export const PAYMENT_ORDERS = [{ value: '', label: 'By name' }, { value: 'most', label: 'Highest amount first' }, { value: 'least', label: 'Lowest amount first' }] as const;
export type PaymentOrder = (typeof PAYMENT_ORDERS)[number]['value'];
export const paymentOrderOf = (chosen: string): PaymentOrder => PAYMENT_ORDERS.find(({ value }) => value === chosen)?.value ?? '';
function inOrder(payments: readonly RunPayment[], order: PaymentOrder): RunPayment[] {
  const way = order === 'most' ? -1 : 1;
  return order === '' ? [...payments] : [...payments].sort((one, other) => way * (paise(one.amount) - paise(other.amount)));
}

/** Whoever is still to be paid comes first. With a headline over each part while both are there. */
export function paymentRows(payments: readonly RunPayment[], { search, show, order = '' }: { search: string; show: PaymentShow | ''; order?: PaymentOrder }): PaymentRow[] {
  const wanted = search.trim().toLowerCase();
  const found = inOrder(payments, order).filter((payment) => (show === '' || SHOWS[show].has(payment)) && `${payment.employee.name} ${payment.employee.employeeCode}`.toLowerCase().includes(wanted));
  const [toPay, others] = [found.filter(isOpen), found.filter((payment) => !isOpen(payment))];
  const rowsOf = (some: readonly RunPayment[]): PaymentRow[] => some.map((payment) => ({ row: 'payment', id: payment.id, payment }));
  if (toPay.length === 0 || others.length === 0) return rowsOf(found);
  return [{ row: 'title', id: 'to-pay', title: 'Still to pay' }, ...rowsOf(toPay), { row: 'title', id: 'others', title: 'Paid, held and undone' }, ...rowsOf(others)];
}

/** Where all payments stand. Of a run with somebody who is with the Owner it is said about this list alone. */
export function paymentsSummary({ payments, paid, withOwner }: Pick<RunPayments, 'payments' | 'paid' | 'withOwner'>): string {
  const of = (state: PaymentState) => payments.filter(isIn(state));
  const isAll = paid === 'ALL';
  return [
    isAll ? `Everybody ${withOwner ? 'in this list ' : ''}is paid.` : `To pay: ${countText(of('OPEN'))}.`,
    ...(of('SENT').length > 0 ? [`With the bank: ${countText(of('SENT'))}.`] : []), `Paid: ${countText(of('PAID'))}.`, `Held: ${of('HELD').length}.`,
  ].join(' ');
}

/** Why the books ask whether the unpaid salaries stand there already, and what to do when they do not. */
export function noEntryText({ books, type }: Pick<FullRun, 'books' | 'type'>, startsOn: string | null): string {
  const isBefore = !!books && !!startsOn && books.day < startsOn;
  const why = isBefore ? `${type === 'LEAVER' ? 'the last working day was' : 'its month ended'} before they started` : 'it was approved before they were in use';
  return `The books do not have this run, because ${why}. If the salaries do not stand there, ${books?.mayApproveAgain ? 'the Owner can send the run back and approve it again.' : 'ask your accountant to enter them first.'}`;
}
