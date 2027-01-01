import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrChoiceField, HrDateField, HrMoneyField, HrReasonField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFindings } from '@/components/hr/HrFindings';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrMoneyAccountField } from '@/components/hr/HrPayFields';
import { HrReasonSheet } from '@/components/hr/HrReasonSheet';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrMoneyAccount } from '@/hooks/use-hr-money-account';
import { readDue, useDueFileCheck, useReadSinceOpen, type useHrDues } from '@/hooks/use-hr-pay-dues';
import { useHrPayFile } from '@/hooks/use-hr-pay-file';
import { useHrWindow } from '@/hooks/use-hr-window';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { clockOf, companyToday } from '@/lib/hr/clock';
import {
  aboutIn, approveRequest, approveText, bookAnswers, bookQuestions, DUE_FORM_WORDS, enteredSince, enteredText, fileError, FIRST_WAS_ENTERED, isConfirmed, lawText, madeSince, madeText, moveProblems, moveRequest, moveStart, NOT_TICKED, noPayText, openChangedText,
  paymentContent, paymentProblems, paymentStart, paymentToSend, payRequest, pfFileAsked, takeBackRequest, WHOSE, type MoveForm, type PaymentForm, type SentPayment,
} from '@/lib/hr/due-form';
import { dueName, fileName, lastDayText, madeFileText, openAmount, paymentText } from '@/lib/hr/due-text';
import type { Due, DueFile, DuePayment, OpenFile } from '@/lib/hr/due-types';
import { SAVE_WORDS } from '@/lib/hr/pay-file-text';
import { people, rupees } from '@/lib/hr/payroll-format';
import { mayBeSaved, NO_PROBLEM, STILL_SENDING } from '@/lib/hr/save-problem';
import { newSaveKey } from '@/lib/save-key';

/** The windows of one due. The website's features/hr/dues/DueDialogs. `due`: as the list has it now, also while a window is open. */
type DuesQuery = ReturnType<typeof useHrDues>;
type SheetProps = { due: Due; sender: HrSender; onClose: () => void };

const NotRead = ({ retry }: { retry: (() => void) | null }) => (retry ? <StaleNotice message="Could not look whether this is still so." onRetry={retry} /> : null);

/** What the server calls wrong by its name. The account stands beside the form, as only some days ask for one. */
const PAY_FIELDS = ['paidOn', 'amount', 'interest', 'fee', 'challan', 'holdsHidden', 'booksAccountId'];
/**
 * Enters one challan. `last`: the payment that was sent last, which the page keeps, so that it is the same one in a window that is opened
 * again after a lost answer. `whyNot`: nothing can be entered any more, as somebody can be hidden or the run sent back while the window is open.
 */
export function HrPayDueSheet({ due, query, whyNot, last, onLast, sender, onClose }: SheetProps & { query: DuesQuery; whyNot: string | null; last: SentPayment | null; onLast: (sent: SentPayment | null) => void }) {
  const [openedWith] = useState(due);
  const form = useHrForm<PaymentForm>({ start: paymentStart(due, companyToday()), isTakenOnce: true, fields: PAY_FIELDS });
  const { values, unknown, problem: { fields: errors } } = form;
  const { isFresh, retry } = useReadSinceOpen(query);
  const account = useHrMoneyAccount({ how: 'ANY', date: values.paidOn, isNeeded: !!due.books });
  const asked = bookQuestions(due, account.isAsked, values.holdsHidden === 'YES');
  const [said, setSaid] = useState(NOT_TICKED);
  /** The server has the key with something else: what was sent first was entered. */
  const [isUsed, setUsed] = useState(false);
  // Also when the server wants to know it, because somebody was hidden since the page was read.
  const asksWhose = due.asksWhose === true || values.holdsHidden !== '' || errors.holdsHidden !== undefined;

  const landed = enteredSince(last, due);
  const entered = unknown ? landed : null;
  const isOver = isUsed || entered !== null;
  const hasAccount = !account.isAsked || account.accounts.length > 0;
  const words = DUE_FORM_WORDS.pay;
  // Once the payments are with the Owner, or the run is sent back, nobody can say here what is open.
  const open = whyNot ? '' : ` ${rupees(openAmount(due))} is open.`;
  const changed = isOver || whyNot ? null : openChangedText(openedWith, due);
  const noPay = noPayText(due.books, account.isAsked);

  async function save() {
    const content = paymentContent(values, account.sent);
    const isSaved = await form.submit({ ...paymentProblems(values, asksWhose), ...account.wrong }, async () => {
      // A payment of an earlier window that is in the list by now has used up its key.
      const next = paymentToSend(landed && !unknown ? null : last, due, content, newSaveKey);
      onLast(next);
      try {
        const sent = await sender.send<Due>([due.id], payRequest(due, content, bookAnswers(asked, said), next.request.key));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        if (describeError(error).code === 'KEY_USED') {
          setUsed(true);
          onLast(null);
          return FIRST_WAS_ENTERED;
        }
        if (mayBeSaved(error)) onLast({ ...next, isLost: true });
        throw error;
      }
    });
    if (!isSaved) return;
    onLast(null);
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet
      title={words.title}
      subtitle={dueName(due)}
      // Nothing that is typed would be lost any more, and the button must not be pressed again.
      form={isOver ? { ...form, ...(entered ? { problem: NO_PROBLEM } : {}), close: async (close) => close() } : form}
      label={words.label}
      disabled={isOver || whyNot !== null || !isFresh || !account.isReady || !hasAccount || !isConfirmed(asked, said)}
      endIsNew={entered ? 'entered' : whyNot ?? changed ?? ''}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{words.about}</HrSheetText>
      <HrDateField label="Paid on" max={companyToday()} {...form.field('paidOn')} />
      <HrMoneyField label="Amount" hint={`Without interest and fee.${open}`} {...form.field('amount')} />
      <HrMoneyField label="Interest (optional)" {...form.field('interest')} />
      <HrMoneyField label="Fee or damages (optional)" {...form.field('fee')} />
      <HrTextField label="Challan number" maxLength={60} autoCorrect={false} {...form.field('challan')} />
      {asksWhose ? <HrChoiceField<'YES' | 'NO'> label={words.whose} choices={WHOSE} {...form.field('holdsHidden')} /> : null}
      <HrMoneyAccountField account={account} error={errors.booksAccountId} />
      {asked.unpaid !== null ? <HrYesNoField label={asked.unpaid} hint={words.notBooked} value={said.unpaid === asked.unpaid} onChange={(isYes) => setSaid((now) => ({ ...now, unpaid: (isYes && asked.unpaid) || '' }))} /> : null}
      {noPay ? <HrSheetText tone="warning">{noPay}</HrSheetText> : null}
      {asked.known !== null ? (
        <>
          <HrSheetText tone="warning">{asked.known}</HrSheetText>
          <HrYesNoField label={words.knows} value={said.known === asked.known} onChange={(isYes) => setSaid((now) => ({ ...now, known: (isYes && asked.known) || '' }))} />
        </>
      ) : null}
      {changed ? <HrSheetText tone="info">{changed}</HrSheetText> : null}
      {entered ? <HrSheetText tone="info">{enteredText(entered)}</HrSheetText> : whyNot ? <HrSheetText tone="warning">{whyNot}</HrSheetText> : null}
      <NotRead retry={retry} />
    </HrFormSheet>
  );
}

/** Another last day, or that of the law again. */
export function HrMoveDueSheet({ due, sender, onClose }: SheetProps) {
  const form = useHrForm<MoveForm>({ start: moveStart(due), isTakenOnce: true, read: async () => moveStart(await readDue(due.id)), fields: ['dueOn', 'reason'] });
  const { values } = form;
  const words = DUE_FORM_WORDS.move;

  async function save() {
    const isSaved = await form.submit(moveProblems(values), async () => {
      const sent = await sender.send<Due>([due.id], moveRequest(due, values));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={dueName(due)} form={form} label={words.label} onSave={() => void save()} onClose={onClose}>
      <DetailField label="Now it is" value={lastDayText({ dueOn: values.now })} />
      <HrDateField label="Last day to pay" hint={lawText(values)} {...form.field('dueOn')} />
      <HrReasonField hint="Such as: the authority has given more time." {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** A payment that was entered by mistake. Taken back twice, it is taken back once. */
export function HrTakeBackDuePaymentSheet({ due, payment, sender, onClose }: SheetProps & { payment: DuePayment }) {
  const words = DUE_FORM_WORDS.takeBack;
  return (
    <HrReasonSheet
      title={words.title}
      about={aboutIn(due, `challan ${payment.challan}`)}
      follows={[words.about, ...(payment.account ? [words.inBooks] : [])]}
      label={words.label}
      danger
      done={words.done}
      request={(reason) => takeBackRequest(due, payment.id, reason)}
      sendAs={due.id}
      sender={sender}
      onClose={onClose}
    >
      <HrAmountLine label={`Challan ${payment.challan}`} amount={rupees(payment.amount)} note={paymentText(payment, !!due.books)} />
    </HrReasonSheet>
  );
}

const inSentence = (file: Pick<DueFile, 'what' | 'ownerOnly'>) => fileName(file).replace(/^F/, 'f');

/** The day on which the portal approved the return with this file. `file`: as it was when the window opened. */
export function HrApproveDueFileSheet({ due, query, file, sender, onClose }: SheetProps & { query: DuesQuery; file: DueFile }) {
  const form = useHrForm({ start: { approvedOn: companyToday() }, isTakenOnce: true });
  const { isFresh, retry } = useReadSinceOpen(query);
  const words = DUE_FORM_WORDS.approve;
  const now = due.files.find(({ id }) => id === file.id);
  // By somebody else meanwhile, or by the own press whose answer was lost.
  const isApproved = !form.sending && now?.approvedOn != null;

  async function save() {
    const isSaved = await form.submit({}, async () => {
      const sent = await sender.send<Due>([due.id], approveRequest(due, file.id, form.values.approvedOn));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet
      title={words.title}
      subtitle={aboutIn(due, inSentence(file))}
      form={isApproved ? { ...form, problem: NO_PROBLEM, close: async (close) => close() } : form}
      label={words.label}
      disabled={!isFresh || isApproved || !now}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{approveText(file.people)}</HrSheetText>
      <HrDateField label="Approved on" min={clockOf(file.at).date} max={companyToday()} {...form.field('approvedOn')} />
      {isApproved && now ? <HrSheetText tone="info">{madeFileText(now)}</HrSheetText> : null}
      <NotRead retry={retry} />
    </HrFormSheet>
  );
}

/** The portal did not approve it, and it was entered by mistake. `file`: as it was when the window opened. */
export function HrNotApprovedSheet({ due, query, file, sender, onClose }: SheetProps & { query: DuesQuery; file: DueFile }) {
  const form = useHrForm({ start: {}, isTakenOnce: true });
  const { isFresh, retry } = useReadSinceOpen(query);
  const words = DUE_FORM_WORDS.undo;
  const now = due.files.find(({ id }) => id === file.id);
  // Undone by the own press whose answer was lost, or entered anew by somebody else, which this window is not about.
  const isOther = !form.sending && now?.approvedOn !== file.approvedOn;

  async function save() {
    const isSaved = await form.submit({}, async () => {
      const sent = await sender.send<Due>([due.id], approveRequest(due, file.id, null));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={aboutIn(due, inSentence(file))} form={isOther ? { ...form, problem: NO_PROBLEM } : form} label={words.label} disabled={!isFresh || isOther} endIsNew={isOther ? 'other' : ''} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{words.about}</HrSheetText>
      <HrSheetText tone={isOther ? 'info' : 'plain'}>{madeFileText(now ?? file)}</HrSheetText>
      <NotRead retry={retry} />
    </HrFormSheet>
  );
}

/** Says what is wrong before the file for PF is made: the portal refuses the whole file for one line. */
export function HrPfFileSheet({ due, query, file, onClose }: Omit<SheetProps, 'sender'> & { query: DuesQuery; file: OpenFile }) {
  const check = useDueFileCheck(due, file);
  const { isFresh, retry } = useReadSinceOpen(query);
  const { shareFile, saveFile } = useHrPayFile();
  const { problem, sending, submit } = useHrWindow();
  const [signAtEnd, setSignAtEnd] = useState(false);
  /** The files that were in the list when the button was pressed last. */
  const [before, setBefore] = useState<readonly string[]>([]);
  const words = DUE_FORM_WORDS.file;
  const { data } = check;
  // The server writes each file down, so a second one is made only by somebody who knows of the first.
  const made = problem.window && !sending ? madeSince(before, due, file) : null;
  const canMake = data?.stops.length === 0 && !check.isFetching && !check.isError && isFresh && made === null;

  const make = (isToSave: boolean) =>
    submit({}, async () => {
      setBefore(due.files.map(({ id }) => id));
      const why = await (isToSave ? saveFile : shareFile)({ asked: pfFileAsked(due, file, signAtEnd), failed: 'The file was not made', errorOf: fileError });
      if (why) return why;
      if (isToSave) showToast(SAVE_WORDS.done);
      onClose();
    });

  return (
    <HrSheet
      title={fileName(file)}
      subtitle={dueName(due)}
      busy={sending}
      endIsNew={made?.id ?? problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={SAVE_WORDS.label} icon="download-outline" variant="secondary" size="sm" disabled={sending || !canMake} onPress={() => void make(true)} />
          <Button label={words.label} icon="share-outline" size="sm" loading={sending} disabled={!canMake} onPress={() => void make(false)} />
        </>
      }
    >
      {check.isError ? <StaleNotice message={getApiErrorMessage(check.error, 'Could not check the file.')} onRetry={() => void check.refetch()} /> : null}
      {data ? (
        <>
          <DetailField label="In the file" value={people(data.people)} />
          {data.stops.length > 0 ? (
            <>
              <HrSheetText tone="problem">{`${words.stops.title}. ${words.stops.body}`}</HrSheetText>
              <HrFindings items={data.stops} disabled={sending} onLeave={onClose} />
            </>
          ) : null}
          {data.warnings.length > 0 ? (
            <>
              <HrSheetText tone="warning">{words.warnings}</HrSheetText>
              <HrFindings items={data.warnings} disabled={sending} onLeave={onClose} />
            </>
          ) : null}
          <HrSheetText>{words.about}</HrSheetText>
          <HrSheetText>{SAVE_WORDS.about}</HrSheetText>
          <HrYesNoField label={words.signAtEnd} value={signAtEnd} onChange={setSignAtEnd} disabled={sending} />
        </>
      ) : check.isError ? null : <DetailSkeleton />}
      {made ? <HrSheetText tone="info">{madeText(made)}</HrSheetText> : problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
      <NotRead retry={retry} />
    </HrSheet>
  );
}
