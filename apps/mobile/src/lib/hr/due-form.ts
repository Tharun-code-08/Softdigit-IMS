import { paise, sentAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate } from '@/lib/hr/dates';
import { DUE_KINDS, dueName, madeFileText, openAmount, type DueList } from '@/lib/hr/due-text';
import type { Due, DueFile, DueFileKind, DueInBooks, DuePayment, TableFormat } from '@/lib/hr/due-types';
import type { HrFileAsked } from '@/lib/hr/fetch-file';
import { lostAs } from '@/lib/hr/pay-file-text';
import { people, rupees } from '@/lib/hr/payroll-format';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';

/** The windows of a due: what is typed in them, what is wrong with it, and what is sent. The website's features/hr/dues/DueDialogs and DueMoney. */

const pathOf = ({ id }: Pick<Due, 'id'>, step = '') => `/payroll/dues/${encodeURIComponent(id)}${step}`;
const tidy = (typed: string) => typed.trim().replace(/\s+/g, ' ');

export const DUE_FORM_WORDS = {
  pay: {
    title: 'Enter a payment', label: 'Enter', done: 'Payment entered', about: 'Enter each challan on its own. This moves no money: pay at the portal first.',
    whose: 'Does this payment hold pay that only you see?', notBooked: 'A run behind this made no entry in the books. If the amount does not stand there, ask your accountant to enter it first.',
    noPay: 'The books have no entry for it, so this amount stays open there, on the account for professional tax. Your accountant can say what to do with it.', knows: 'I know that',
  },
  move: { title: 'Change the last day', label: 'Save', done: 'Last day changed', noLaw: 'The day of the law is not known for this month.' },
  takeBack: { title: 'Take this payment back', label: 'Take back', done: 'Payment taken back', about: 'For a payment that was entered by mistake. It stays in the list with your reason.', inBooks: 'Its entry in the books is turned round.' },
  approve: { title: 'The portal approved the return', label: 'Save', done: 'Return marked as approved' },
  undo: { title: 'The portal did not approve it', label: 'Not approved', done: 'The return is not marked as approved any more', about: 'Then the people in this file do not count as filed any more.' },
  file: {
    label: 'Share the file', about: 'The file has the PF number and the pay of each person. Nothing is filed by making it: upload it at the portal. Who made it is written into the change history.',
    stops: { title: 'The file cannot be made yet', body: 'Put this right first.' }, warnings: 'Look at this before you upload the file', signAtEnd: 'The portal wants the separator at the end of each line',
    /** The server writes a file down before it sends it. */
    lost: 'No file came back, so it may stand in the list without having reached this phone. Look at the files for the portal before you make it again.',
  },
} as const;
export const WHOSE = [
  { value: 'NO', title: 'No', body: 'HR sees this payment.' },
  { value: 'YES', title: 'Yes', body: 'It is also for somebody whose pay is hidden. Then only you see what was paid.' },
] as const;
/** The server says the same sentence for a due that others do not see. */
const SHOWS = 'Everybody who can open the books sees this payment, what it is for and how much of it each shop has, but no name.';

/** `holdsHidden`: whether the payment holds pay that only the Owner sees, as the server calls it. '': not said. */
export type PaymentForm = { paidOn: string; amount: string; interest: string; fee: string; challan: string; holdsHidden: 'YES' | 'NO' | '' };
export const paymentStart = (due: Due, today: string): PaymentForm => ({ paidOn: today, amount: openAmount(due), interest: '', fee: '', challan: '', holdsHidden: '' });

/** As the server takes it. 0 is right here: a challan can be for interest alone. */
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const WRONG_AMOUNT = 'Type an amount such as 5000 or 5000.50.';
const isAmount = (typed: string) => AMOUNT.test(sentAmount(typed));
export function paymentProblems({ amount, interest, fee, challan, holdsHidden }: PaymentForm, asksWhose: boolean): Record<string, string> {
  return {
    ...(!isAmount(amount) && { amount: WRONG_AMOUNT }),
    ...(sentAmount(interest) && !isAmount(interest) && { interest: WRONG_AMOUNT }),
    ...(sentAmount(fee) && !isAmount(fee) && { fee: WRONG_AMOUNT }),
    ...(!challan.trim() && { challan: 'Type the challan number.' }),
    ...(asksWhose && !holdsHidden && { holdsHidden: 'Choose one of the two.' }),
  };
}

/** What somebody has to confirm about the books. Each is the sentence that stood on the screen, so that a yes counts for that one alone. */
export type BookQuestions = { unpaid: string | null; known: string | null };
/** `isAsked`: the books are in use on the day of the payment. */
export function bookQuestions({ kind, books }: Pick<Due, 'kind' | 'books'>, isAsked: boolean, holdsHidden: boolean): BookQuestions {
  if (!isAsked) return { unpaid: null, known: null };
  return {
    unpaid: books?.notThere ? `${rupees(books.notBooked)} of unpaid ${DUE_KINDS[kind]} stand in the books already.` : null,
    known: books?.mustKnow ?? (holdsHidden ? SHOWS : null),
  };
}
/** What was ticked. With another amount or another sentence it counts no more. */
export type BookAnswers = { unpaid: string; known: string };
export const NOT_TICKED: BookAnswers = { unpaid: '', known: '' };
export const isConfirmed = (asked: BookQuestions, said: BookAnswers) => (asked.unpaid === null || said.unpaid === asked.unpaid) && (asked.known === null || said.known === asked.known);
/** Only what was asked and answered. */
export const bookAnswers = (asked: BookQuestions, said: BookAnswers): { unpaidInBooks?: true; knowsBooks?: true } => ({
  ...(asked.unpaid !== null && said.unpaid === asked.unpaid && { unpaidInBooks: true as const }), ...(asked.known !== null && said.known === asked.known && { knowsBooks: true as const }),
});
/** How much of the payment stays open in the books. */
export const noPayText = (books: DueInBooks | null | undefined, isAsked: boolean) => (isAsked && books && paise(books.noPay) > 0 ? `${rupees(books.noPay)} of this is professional tax that no salary took. ${DUE_FORM_WORDS.pay.noPay}` : null);

export type PaymentContent = { paidOn: string; amount: string; interest?: string; fee?: string; challan: string; holdsHidden?: boolean; booksAccountId?: string };
/** What the payment is. By this the server knows it again. `account`: of useHrMoneyAccount. */
export function paymentContent({ paidOn, amount, interest, fee, challan, holdsHidden }: PaymentForm, account: { booksAccountId?: string }): PaymentContent {
  const [more, extra] = [sentAmount(interest), sentAmount(fee)];
  return { paidOn, amount: sentAmount(amount), ...(more && { interest: more }), ...(extra && { fee: extra }), challan: tidy(challan), ...(holdsHidden && { holdsHidden: holdsHidden === 'YES' }), ...account };
}

/**
 * The payment that was sent last for a due. `isLost`: no answer came back, so it may have been entered. `known`: the payments that were
 * there before it.
 */
export type SentPayment = { request: RequestKey; isLost: boolean; challans: readonly string[]; known: readonly string[] };
/**
 * The same payment keeps its key and another one gets its own. While an answer is missing, whatever is typed differently keeps the key
 * too: then the server enters only one of the two, whichever comes first.
 */
export function paymentToSend(last: SentPayment | null, { id, payments }: Pick<Due, 'id' | 'payments'>, content: PaymentContent, newKey: () => string): SentPayment {
  const payload = { due: id, ...content };
  if (last?.isLost) return { ...last, request: { ...last.request, payload: JSON.stringify(payload) }, challans: [...last.challans, content.challan] };
  return { request: requestKeyFor(last?.request ?? null, payload, newKey), isLost: false, challans: [content.challan], known: (payments ?? []).map((one) => one.id) };
}
/** The payment without an answer, once it stands in the list, also when it was taken back since. Then its key is used up. */
export const enteredSince = (last: SentPayment | null, { payments }: Pick<Due, 'payments'>): DuePayment | null =>
  (last?.isLost && payments?.find(({ id, challan }) => !last.known.includes(id) && last.challans.includes(challan))) || null;
export const enteredText = ({ challan, amount }: Pick<DuePayment, 'challan' | 'amount'>) => `Challan ${challan} over ${rupees(amount)} is in the list now, so it was entered. Go back to look at it.`;
/** After KEY_USED: the server has the key with what was sent first. */
export const FIRST_WAS_ENTERED = 'What you sent first was entered, and this was not. Go back and look at the payments.';

export const payRequest = (due: Pick<Due, 'id'>, content: PaymentContent, answers: ReturnType<typeof bookAnswers>, key: string): HrRequest => ({ path: pathOf(due, '/paid'), body: { ...content, ...answers, key } });

/** What else is open since the window was opened, such as when somebody has entered a challan meanwhile. */
export function openChangedText(before: Due, now: Due): string | null {
  const [was, is] = [openAmount(before), openAmount(now)];
  return was === is ? null : `This changed while the window was open: ${rupees(is)} is open now, not ${rupees(was)}.`;
}

/** With the day and the version that are on the screen. */
export type MoveForm = { dueOn: string; reason: string; version: number; byLaw: string | null; now: string | null };
export const moveStart = ({ dueOn, dueByLaw, version }: Due): MoveForm => ({ dueOn: dueOn ?? '', reason: '', version, byLaw: dueByLaw, now: dueOn });
export const moveProblems = ({ dueOn, reason }: MoveForm): Record<string, string> => ({ ...(!dueOn && { dueOn: 'Choose a day.' }), ...(!reason.trim() && { reason: 'Write why.' }) });
/** The day of the law is no moved one. */
export const moveRequest = (due: Pick<Due, 'id'>, { dueOn, reason, version, byLaw }: MoveForm): HrRequest => ({ method: 'PATCH', path: pathOf(due), body: { dueOn: dueOn === byLaw ? null : dueOn, reason: reason.trim(), version } });
export const lawText = ({ byLaw }: Pick<MoveForm, 'byLaw'>) => (byLaw ? `By the law it is ${formatDate(byLaw)}.` : DUE_FORM_WORDS.move.noLaw);

export const takeBackRequest = (due: Pick<Due, 'id'>, paymentId: string, reason: string): HrRequest => ({ path: pathOf(due, `/paid/${encodeURIComponent(paymentId)}/take-back`), body: { reason } });
/** Null: the portal did not approve it. */
export const approveRequest = (due: Pick<Due, 'id'>, fileId: string, approvedOn: string | null): HrRequest => ({ path: pathOf(due, `/files/${encodeURIComponent(fileId)}/approved`), body: { approvedOn } });
export const approveText = (count: number | null) => `From then on everybody in this file${count !== null ? ` (${people(count)})` : ''} counts as filed. Who comes later goes into another file for the same month.`;

/** Which file for PF: of the month or of arrears, and for the Owner the one of their own people. */
export type FileAsked = { what: DueFileKind; ownerOnly: boolean };
export const fileCheckAsked = (due: Pick<Due, 'id'>, { what, ownerOnly }: FileAsked) => ({ path: pathOf(due, '/file-check'), params: { what, ownerOnly } });
export const correctionsPath = (id: string) => pathOf({ id }, '/corrections');
export const pfFileAsked = (due: Pick<Due, 'id' | 'month'>, { what, ownerOnly }: FileAsked, signAtEnd: boolean): HrFileAsked => ({
  method: 'POST', path: pathOf(due, '/file'), body: { what, ownerOnly, signAtEnd }, name: `pf-${what === 'MONTH' ? 'return' : 'arrears'}-${due.month}${ownerOnly ? '-owner' : ''}.txt`,
});
/** Says of a file without an answer that it may stand in the list. */
export const fileError = lostAs(DUE_FORM_WORDS.file.lost);
/** A file like the one that was asked for and did not reach the phone, once it stands in the list. `before`: the ids of those that were there. */
export const madeSince = (before: readonly string[], { files }: Pick<Due, 'files'>, { what, ownerOnly }: FileAsked): DueFile | null =>
  files.find((file) => !before.includes(file.id) && file.what === what && file.ownerOnly === ownerOnly) ?? null;
export const madeText = (file: DueFile) => `This file stands in the list now, but it has not reached this phone. ${madeFileText(file)} The list keeps no copy of it, so if you need it, go back and make it again. Then mark only the one that you upload as approved.`;

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const listFileAsked = (due: Pick<Due, 'id' | 'kind' | 'month'>, { name, placeId }: DueList, format: TableFormat): HrFileAsked => ({
  method: 'POST', path: pathOf(due, '/list'), body: { format, ...(placeId && { placeId }) }, name: `${[slug(DUE_KINDS[due.kind]), placeId && slug(name), due.month].filter(Boolean).join('-')}.${format}`,
});
/** Below the title of a window: "PF for January 2027, file of the month". */
export const aboutIn = (due: Pick<Due, 'kind' | 'month'>, what: string) => `${dueName(due)}, ${what}`;
