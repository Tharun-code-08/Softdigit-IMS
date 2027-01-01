import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTLE_LABEL, SETTLING, TO_BANK } from './bank-pay';
import { GROUPS, NOT_IN_NUMBERS, NOT_TOLD, NOTHING_IN_BOOKS, OTHER } from './check-text';
import { ARREARS_HELP, closedFacts, HOLD_TEXT, MATERNITY_HELP, MATERNITY_PAYERS, PF_PAYERS } from './input-text';
import { LEAVE_LABELS } from './leave-pay-form';
import { ANOTHER_ONE, LAST_TRY } from './lost-tries';
import { companyRows, GROUP_TEXT } from './line-text';
import type { RunStatus } from './pay-types';
import { CASH_NOTE, CHANGING, FILE_FORMATS, MAKING, paymentProblem, RECORDING, REFERENCES, WAYS } from './payment-requests';
import { HOW, NO_ACCOUNT, notPaidText, ONLY_HR_READS, PAYMENT_STATE, SAY_FIRST, STEP_LABEL, STEP_WORDS } from './payment-text';
import { refusal } from './run-fixtures';
import { LIST_CHANGED, SENDING } from './run-requests';
import { ANOTHER_RUN, CALCULATING, DELETING } from './run-start';
import { reasonText, STATUS_LABEL } from './run-view';
import { NOBODY_KNOWS, ONE_IS_DIFFERENT, ONE_LOST } from './save-in-turn';
import { BEFORE_RELEASE } from './slip-release';

/** As text: the website's files use their own `@/` names, which lead elsewhere here, and the components of this app need a phone. */
const read = (file: string) => readFileSync(path.resolve(__dirname, file), 'utf8').replace(/\r/g, '').replace(/&apos;/g, "'");
const website = (file: string) => read(`../../../../web/src/features/hr/payroll/${file}`);
const PARTS = ['HrBankFileSheet', 'HrBankPaySheets', 'HrFullRun', 'HrInputParts', 'HrInputSheets', 'HrOldRun', 'HrOtherRuns', 'HrPersonInputs', 'HrRunInputs', 'HrRunInputsCard', 'HrRunStart', 'HrTrial', 'HrPaymentParts', 'HrPaymentSheets', 'HrPayOldRunSheet', 'HrPayslipOfRun', 'HrRunCheck', 'HrRunExport', 'HrRunHead', 'HrRunLists', 'HrRunLoaded', 'HrRunPayments', 'HrRunSheets'].map((name) => `../../components/hr/${name}.tsx`);
const LOGIC = ['run-view', 'check-text', 'run-requests', 'line-text', 'payment-text', 'payment-requests', 'slip-release', 'amounts', 'amount-form', 'bank-pay', 'input-text', 'leave-pay-form', 'lost-tries', 'number-form', 'run-start', 'save-in-turn', 'trial-form'].map((name) => `./${name}.ts`);
const phone = [...PARTS, ...LOGIC, '../../hooks/use-hr-run-start.ts', '../../../app/(app)/hr/payroll.tsx', '../../../app/(app)/hr/payroll-trial.tsx'].map(read).join('\n');
const CLOSED = { openDays: 0, untimedDays: 0, unpaidDays: 0, missedMinutes: 0, normalMinutes: 0, permissionMinutes: 0, extraMinutes: 0, holidaysWorked: 0, isAbsent: false };

describe('a payroll run has the words of the website', () => {
  it.each<[string, string[]]>([
    ['RunsPage.tsx', [
      'No runs yet', 'Start your first run for a month.', 'They are listed here once somebody starts one.', 'Start a run', 'Open this run', 'Start another run', 'Leaver run', 'Extra run', ' run started', 'One monthly run for each month, and leaver and extra runs beside them.',
    ]],
    ['RunPage.tsx', [
      'There is no run for this month', 'Start it from the list of runs.', 'There is no such run', 'Go on from the list of runs.', 'Someone else has already moved this run. It is now: ', 'Some people are not calculated. Check the list below, then send the run for review again.',
      'Staff or pay changed after these payslips were built.', 'Build the payslips again before you send the run for review.', 'Staff or pay changed after this run was sent for review.',
      'The payslips below do not have these changes. To include them, send the run back to draft and build the payslips again.', 'Waiting for approval', 'The numbers are fixed. To change something, send the run back to draft.', ' Only the Owner can approve it.',
      'You can see this run. The Owner approves it.', 'The payslips are fixed. Pay the staff from your bank, then record the payment here.', 'Bank reference: ', 'Not calculated: ', 'They get no payslip in this run.', 'Days without pay: ',
      'They get a payslip, but no earning is set for some of the days they were employed this month.', 'No payslips yet', 'Build them from pay structures.', 'There is nothing to show for this month.', 'Send without them', 'The list changed while this window was open. Check it again.',
      'The numbers cannot be changed while the run is in review.', 'Net to pay', 'No money moves now', 'Paying the run is a separate step. Until then it can be sent back to draft with a reason.', 'Run approved', 'Sent for review',
      'Build payslips', 'Payslips built for ', 'Taken out of this run:', ', together with ', 'The names and reasons are below.', 'Remove line', 'Line removed', 'The totals of the payslip and the run change with it.', 'This is your own payslip. Only the Owner can add a line or take one out.',
    ]],
    ['month/MonthRun.tsx', [
      'Only you see this run. For everybody else it does not exist.', 'The new payroll is switched off for your company at the moment', '. The people of this run can still be paid.', ', so this run waits.', 'Nobody has chosen yet where the days of a month come from.', 'Choose it on Pay setup first.',
      'Something changed since this was calculated.', 'The payslips and totals below do not have it yet.', 'Something changed since this run was sent for review.', 'The numbers below do not have it. To take it in, send the run back and calculate again.', ', the last one on ', 'Reference: ',
      'The payslips are fixed. Only the Owner can send the run back to draft', ', and only until somebody is paid', 'Last working day ', 'Pay by ', 'In the books on ', 'The books do not have this run.', 'Type what the month brought, then calculate.', 'In another run: ',
      ' of these people is in another run, so it is not in this one.', 'Decide for everybody', 'All payslips', 'To look at', 'There is no payslip to show here.', 'This person has no payslip in this run.', 'This is not the normal pay of ', 'What counts for PF and ESI: ', 'Compared with ', 'Designation', 'Net pay',
      'earnings', 'taken off', 'after deductions', 'Calculate again', 'Delete this draft', CALCULATING.not.slice(0, -1), CALCULATING.look, 'Calculated for ', 'Taken out of this run: ', 'The names and reasons are under Payslips.',
      'The pay of an open month comes with its monthly run, and what is typed for that month too.', 'A number that you put right here does not change it. Which run settles the difference stands ',
      'The days and hours come from the closed month. Only earnings and deductions are typed here, and the hours of days before attendance began.', 'Nobody is in your own run of ', 'The people whose pay you hid are listed here.', 'Nobody works here in ',
      'Everybody who works here in the month is listed here.', 'Nobody in this month fits the search.', 'Not in the payroll of this month', 'Not paid yet', 'Hours are missing', ' too much was paid, and no run takes it back', 'A number was changed after the approval', 'The Owner types this.',
    ]],
    ['month/InputsDrawer.tsx', [
      NOBODY_KNOWS, ONE_IS_DIFFERENT, ONE_LOST, 'Save and next', 'Type a number with at most two decimals, such as 1.5.', 'Change a number first. The reason is saved with it.', 'Write why.', ' is not in the payroll of ', 'What is typed here has to be taken out.', ' is approved for ',
      'A paid day that you change under Month close does not change that payslip.', 'A number that you put right here does not change that payslip.', ' too much was paid.', 'No run takes it back: collect it outside payroll.', ' is not paid yet for ', 'It is still open, and this run pays it.',
      'It is still open. The next leaver run pays it.', 'It is still open. A later run pays it.', 'Left out of the ', 'That does not count for this run.', 'What is typed here counts when the month is paid.', 'Take back', 'Days or hours are typed for this month',
      'The days come from attendance now, so they have to be taken out.', 'For everything that you change above. Everybody who sees pay can read it.', 'Saved before that: ', 'Saved for ', 'Add an earning or a deduction', 'Hold the salary', 'Leave out of this run', 'This run settles the difference.',
      'This run pays what was too little. What was too much stays open for a later run.', 'The next leaver run settles the difference.', 'A later run of your own pays what was too little. It takes back what was too much only while the pay is hidden.',
      'A later monthly run of this person takes the difference, as arrears or as overpaid pay.', 'The run with this month is in review, so nothing can be typed for it now.', 'The run is no longer a draft, so nothing can be typed for it.', 'Nothing is typed for this month.', 'Earnings, deductions and arrears', 'Typed for this month', 'Take out',
    ]],
    ['month/AmountDialogs.tsx', [
      ...PF_PAYERS.map(({ title }) => title), ARREARS_HELP, HOLD_TEXT, 'The server does not work it out. Type what your accountant gives you, and write where it comes from.', 'For a notice that the company did not give. Not for a notice that was not served: that is never taken from pay.',
      'It is taken in full, before everything but PF, ESI and tax. Write the court and the number of the order.', 'Choose a part.', 'Choose a month.', "Type the reference of the inspector's written consent. Without it the company pays this share.", 'It counts in this run alone.',
      'There is none that can be used. Add one under Pay parts, with its kind.', 'The admin charge for that month can go up.', 'Who pays the share of the employee', 'Reference of the consent', '. Say in the reason which ones.', 'Write what was damaged, and what the person said about it.',
      'Everybody who sees pay can read it.', ' added for ', 'The salary of ', ' is held', 'Only the Owner and HR can read this.', 'It does not count any more then. The change history keeps it.', ' taken out',
    ]],
    ['month/use-tries.tsx', [ANOTHER_ONE.title, LAST_TRY, ' Then both count.', ANOTHER_ONE.confirmLabel, ANOTHER_RUN.title, ANOTHER_RUN.message, ANOTHER_RUN.confirmLabel]],
    ['month/LeaveOutDialogs.tsx', [' gets no payslip in this run, and ', ' stays unpaid until another run pays it. What is typed for the month is kept, and counts then.', ' is left out of ', 'Leave out', ' into this run again?', 'Take in', ' is not left out any more', 'Calculate the run again after it.', 'Only the Owner and HR can read it.']],
    ['month/ClosedDaysPart.tsx', [
      ...closedFacts(CLOSED).map(({ label }) => label), ...MATERNITY_PAYERS.map(({ label }) => label), MATERNITY_HELP, 'Days from attendance', ' not closed yet', 'Pay can be calculated once every day of this person is closed.', ' before attendance began', 'Nobody recorded a time on them, so their hours are typed.',
      'Absent on every working day', 'Only time that was worked is paid, and no days off or holidays.', 'Maternity leave', 'Nobody has said yet who pays these days.', 'Open the month close of ',
    ]],
    ['run/RunInputs.tsx', [
      ...Object.values(LEAVE_LABELS), 'Last pay', 'Asked in an earlier leaver run', 'Not typed yet', 'Type the unused leave', 'Change the unused leave', 'Type an amount', 'Nothing is typed for this run.', 'Unused leave', 'Type 0 when none are left.', ' are left on the last working day.',
      ' really worked, without days off, holidays and leave. 0 when there were none.', 'The new payroll does not know it. Without extra time.', 'The last month before these in which there was work says what a day of leave is worth.', 'Of that same month, without extra time. Name the month in the reason.',
      'Type an amount, such as 18000. Type 0 when there was no pay.', 'Type how many days are left. 0 when none are.', 'Type a number of days, such as 25 or 25.5.', ' days of earned leave are left.',
    ]],
    ['run/OtherRunDialogs.tsx', [
      'Start the run', 'It has the last pay of one person: every month that is not paid yet, and what you type for it.', 'This is your own last pay. Only the Owner can start this run.', 'You can choose only somebody of this list, because you may not see the employees.', ' Nobody is in it now.', 'The list is loading.',
      'The list could not be loaded.', 'Somebody who may see the employees can start this run too.', 'Who has left', 'Somebody else', 'Choose the person who leaves.', 'Open that run', 'Leaver run started', 'Extra run started',
      'It has arrears, months that were never paid, and what you type for it. Not the pay of an open month.', 'People whose pay is hidden', 'Only you see this run. For everybody else it does not exist.', 'Choose at least one person.', 'Delete this draft?',
      'What was typed for this run goes with it. What is typed for a month stays. Nobody is paid by it.', 'Draft deleted', DELETING.look,
    ]],
    ['trial/TrialPage.tsx', [
      'This is only a calculation. Nothing is saved.', 'There is no month to try', ' on. Each run is a draft to look at first.', 'Work it out', 'The month was not worked out', 'omebody for whom you typed a number is not in it any more. All the numbers that you typed were taken out, so type those you need again.', 'You typed something since. Work it out again to see it.', 'There is no run of this month to compare with.',
      'Whoever has pay that only the Owner sees is not in this list.', 'net pay in the run of before', 'net pay in the new way', 'for everybody together', 'The month could not be worked out for ', ' missing under "New".', 'What is open stands under the name.', 'Type it in here', ', only for this page',
      'Take these numbers', 'Type a number such as 2 or 1.5.', ' on trial',
    ]],
    ['run/CheckPart.tsx', [
      SENDING.not, ...LIST_CHANGED.split(' What is ').map((words, at) => (at ? `What is ${words}` : words)), 'The check is read again.', 'The run and its check do not fit together', 'Somebody may be working on the run.', 'Before you say yes', 'Must be put right', 'Nothing has to be put right.', 'Look at',
      'Nothing to look at.', 'Looked at', 'Only the Owner can put this right.', 'Only the Owner or HR can send this run for review.', 'Pay changed since the last payroll', 'Pay changed after this review, so it is not in these numbers', 'Paid by the company on top', 'I know that', 'Your books start later, so this run makes no entry.', 'With your yes the run goes into the books on ',
      'Later each payment is an entry of its own: whoever can open the books sees its amount, but no name.', 'The bank or ID numbers of ', ' could not be read, so nobody can say whether two people share one.', ' is not finished, so nothing is compared with it.', 'There is no payroll of ', ' to compare with.',
    ]],
    ['run/check-text.ts', [NOT_TOLD, NOTHING_IN_BOOKS, 'Calculate first.', 'Calculate again first.', ' be put right first.', ' not ticked yet.']],
    ['run/out-of-date.tsx', [NOT_IN_NUMBERS, 'The run was not approved.', 'To take it in, send the run back to draft first.', 'I know that']],
    ['run/ApproveDialog.tsx', ['The run was not approved.', 'The payslips stay as they are. Afterwards only the Owner can send the run back to draft, with a reason, until somebody is paid.']],
    ['ReturnRunDialog.tsx', ['It can be changed again, and needs a new review and approval.', 'It is shown on the run.', 'Write the reason in a few words', 'Its entry in the books is turned round on the same day.', 'Run sent back to draft', 'the later run', 'your own run of ']],
    ['OwnerOnlyNote.tsx', [
      'Only the Owner sees this pay, so it is not in the payslips and totals here.', ' of this run is with the Owner.', 'Nobody else sees their names here.', 'They belong into your own run.', 'No payroll run pays them: you pay them yourself, outside payroll.', ' whose pay you hid ', ' of this month, whose pay you hid, ',
      'Everybody whose pay you hid and who has no payslip here, also people who were not employed in this month:',
    ]],
    ['OwnRunButton.tsx', ['Open your own run', 'Start your own run', 'Your own run of ']],
    ['AddLineDialog.tsx', ['Add a line for ', 'Kind of line', 'Line name', 'Advance recovery', 'Bonus', 'Type a name for the line', 'Type an amount above 0', 'Line added']],
    ['month/CompanyPart.tsx', ["None of it is taken from anybody's pay.", 'Paid by the company', 'On top of the pay. None of it is taken from it.']],
    ['month/line-text.ts', [...Object.values(GROUP_TEXT), 'In full, as set in the pay', 'Once a year, with the pay of this month']],
    ['PayRunDialog.tsx', [
      'Type the bank reference', 'Choose the payment date', 'The payment date cannot be in the future', 'Run marked as paid', 'The run was not marked as paid.', ' Its net total was ', 'when you opened the window, and it has changed since. Compare the new total with what left the bank first.',
      ' has left the bank.', 'Mark paid', 'Bank reference', 'The transaction or batch number from the bank', 'Payment date', 'This records the payment. It does not move money', 'A paid run is closed for good.',
    ]],
    ['payments/NotPaidTicks.tsx', [SAY_FIRST]],
    ['payments/PaymentsPart.tsx', [
      'This run was approved before payments were recorded here.', 'The Owner sends it back and approves it again.', 'Part of this run is with the Owner.', 'Nobody gets money from this run.', 'To pay: ', 'With the bank: ', 'Paid: ', 'Held: ', 'Payslips that have still to be given out: ',
      'No payment gives them out: these people are paid already, or get no money from this run.', 'Open the payslips', 'Tick everybody', 'Make a bank file', 'Record payment', 'The Owner records your own payment.', 'Tick the people first.', 'Still to pay', 'Paid, held and undone', 'Stands in ',
      ', which pays to the account ', 'The bank did not pay it', ' to the account ending ', 'Reference: ', 'Came back on', 'Noticed on', 'To the account ending ', "Approve it in your bank's own internet banking.", 'Your own file', ', made by ',
      ' not paid by this file any more. If it was not uploaded yet, do not upload it.', 'Pay from bank', ...Object.values(STEP_LABEL), ...Object.values(SETTLE_LABEL),
    ]],
    ['payments/RecordDialog.tsx', [
      ...WAYS.map(({ title }) => title), ...Object.values(REFERENCES), 'Record the payment of ', 'This records the payment. It does not move money.', 'Their payslips are given out with it.', 'How they were paid', 'The bank has paid what stands in it.', 'Choose how it was paid.', 'Choose a day.',
      'The day cannot be after today.', 'Type the reference.', 'Day of the payment', 'Recorded for ', ' given out', CASH_NOTE, RECORDING.look,
    ]],
    ['payments/FileDialog.tsx', [
      ...FILE_FORMATS.flatMap(({ title, body }) => [title, ...(body ? [body] : [])]), NO_ACCOUNT, MAKING.look, 'Nobody is paid by it until you upload it at the bank.', 'Make the file', 'People whose pay you hid need a file of their own', 'Everybody else (', 'People whose pay you hid (', 'Kind of file', 'Not in the file: ',
      ' pays to the account ', 'This one pays to the account ', 'I have checked these accounts with the people themselves', 'This is a general file', 'No bank has given us its form yet, so your bank may want other columns. Check with it before you upload.', 'Choose the people first.', 'Nobody can stand in the file.',
      'Check the accounts first.', ' is made', 'Nobody is marked as paid by it.', 'Do not upload ', ': in that file too, and paid twice by both.', 'Somebody in it is not paid by it any more.', 'Nobody of this file stands in another one.', 'Each file pays other people, so each has to be uploaded once.',
      'Compare at the bank: ', 'When the bank has paid, record it here.',
    ]],
    ['payments/PayDialog.tsx', [
      ' from the bank', 'The money leaves your account at ', '. It cannot be called back from here.', 'Paid to for the first time. Check each account, then tick it.', 'Each payslip is given out once the bank says that it paid.', 'Sent to ', TO_BANK.look,
    ]],
    ['payments/SettleDialog.tsx', [
      'The bank paid', 'The bank did not pay', "Look at your bank statement or the bank's own page first.", 'It was paid', 'It was not paid', 'Only if the statement shows no payment. If the bank still pays it and you pay it again by a file or by hand, the person is paid twice.', 'Day of the payment',
      'Day you checked', 'The number on the statement. Can stay empty.', 'How you know', 'Write how you know.', 'Recorded as paid', 'Recorded as not paid', SETTLING.look,
    ]],
    ['payments/ChangePaymentDialog.tsx', [
      ...Object.values(STEP_WORDS).flatMap(({ title, text, button, done }) => [title, text, button, done('${name}')]), CHANGING.look, 'Write why.', 'Choose a day from the payment to today.', ' still holds this person.', 'As long as it can be uploaded, the bank can pay from it.', 'Day on which it came back', 'Day on which it was noticed',
    ]],
    ['payments/MoneyAccount.tsx', [
      'Everybody who can open the books sees this amount, but no name.', 'The unpaid salaries stand in the books already, under Net Salary Payable.', 'The books do not have this run, because ', 'the last working day was', 'its month ended', ' before they started', 'it was approved before they were in use',
      '. If the salaries do not stand there, ', 'the Owner can send the run back and approve it again.', 'ask your accountant to enter them first.',
    ]],
    ['payments/payment-text.ts', [...Object.values(HOW), ...Object.values(PAYMENT_STATE), ONLY_HR_READS]],
    ['../payslips/ReleasePayslips.tsx', [
      'All payslips are released', ' payslips are released', BEFORE_RELEASE, 'Release all', 'Release the payslips of ', 'They see their payslip for ', ' in the HR app as soon as its PDF is made.', 'They see their payslips in the HR app as soon as the PDFs are made, also those for an earlier month.',
      'When the run is sent back, the payslips are taken back too.', 'The payslips were not released',
    ]],
  ])('from %s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
    expect(words.filter((word) => !phone.includes(word))).toEqual([]);
  });

  it('for every field, its help and what something typed is called', () => {
    // Without the comments, and without what is put together from several pieces.
    const source = website('month/input-text.ts').replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/`[^`\n]*`/g, '');
    const sentences = [...source.matchAll(/'([^'\n]{12,})'|"([^"\n]{12,})"/g)].map(([, single, double]) => single ?? double).filter((text) => !/^[@.]/.test(text));
    expect(sentences.length).toBeGreaterThan(25);
    expect(sentences.filter((text) => !phone.includes(text))).toEqual([]);
  });

  it('for every code of the check, in the order of its headings', () => {
    const shown = [...website('run/check-text.ts').matchAll(/^ {2}\['([^']+)', \[(.*)\]\],$/gm)].map(([, title, codes]) => [title, codes.replace(/'/g, '').split(', ')]);
    expect(shown).toEqual(GROUPS);
    expect(website('run/check-text.ts')).toContain(`OTHER = '${OTHER}'`);
  });

  it('for why somebody is not calculated, and how far a run is', () => {
    const text = website('payroll-format.ts');
    for (const reason of ['NO_PAY_LINES', 'HOURLY', 'LEFT_WITHOUT_LAST_DAY', 'LAST_DAY_IN_PAST'] as const) expect(text).toContain(`${reason}: '${reasonText({ reason })}'`);
    for (const status of Object.keys(STATUS_LABEL) as RunStatus[]) expect(text).toContain(`${status}: '${STATUS_LABEL[status]}'`);
  });

  it('for what the company pays, in its order', () => {
    const rows = [...website('month/CompanyPart.tsx').matchAll(/\['(\w+)', '([^']+)'\]/g)].map(([, name, label]) => [name, label]);
    const paid = Object.fromEntries(rows.map(([name]) => [name, '1.00']));
    expect(rows).toHaveLength(7);
    expect(companyRows({ ...paid, total: '7.00' } as unknown as Parameters<typeof companyRows>[0]).map(({ label }) => label)).toEqual([...rows.map(([, label]) => label), 'Together']);
  });

  it('for the files that pay nobody any more', () => {
    expect(website('payments/payment-text.ts')).toContain(notPaidText(['${named(names)}'], '${file}'));
  });

  it('and closes a window about payments after the same refusals', () => {
    const said = /LIST_IS_OLD = \[([^\]]*)\]/.exec(website('payments/payment-text.ts'))?.[1] ?? '';
    const codes = [...said.matchAll(/'(\w+)'/g)].map(([, code]) => code);
    expect(codes.length).toBeGreaterThan(8);
    expect(codes.filter((code) => paymentProblem(refusal(409, code, 'x'), RECORDING) === null)).toEqual([]);
  });
});
