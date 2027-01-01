import { useState } from 'react';
import { confirmAction } from '@/components/ConfirmSheet';
import { HrCheckList } from '@/components/hr/HrCheckList';
import { HrChoiceField, HrDateField, HrMoneyField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrButtons } from '@/components/hr/HrParts';
import { HrMoneyAccountField } from '@/components/hr/HrPayFields';
import { HrOtherProblems } from '@/components/hr/HrPaySheets';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrMoneyAccount } from '@/hooks/use-hr-money-account';
import { useMoneyAccounts } from '@/hooks/use-hr-payroll';
import type { SentTries } from '@/hooks/use-sent-tries';
import { paise, sentAmount } from '@/lib/hr/amounts';
import { companyToday } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { ANOTHER_ONE } from '@/lib/hr/lost-tries';
import {
  aboutEntry, closeRequest, closingOf, isSameSkips, isStoredIn, movesEntered, newPaidBack, OWED_STEPS, OWED_WORDS, paidBackOf, paidBackProblems, paidBackRequest, planFormOf, planProblems, planRequest, skippedBefore, stillOpenText, takeBackMoveRequest,
  type PaidBackForm, type PlanForm,
} from '@/lib/hr/owed-steps';
import { HOW_CHOICES, isStillOpen, moveText } from '@/lib/hr/owed-text';
import type { OwedEntry, OwedMove } from '@/lib/hr/owed-types';
import { rupees } from '@/lib/hr/payroll-format';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows of one advance, or of something else that is owed. The website's payroll/owed/OwedDialogs. */
type Props = {
  /** As it was when the window opened. */
  opened: OwedEntry;
  /** As it is now: it is read again after each try, also after one that was refused or got no answer. */
  entry: OwedEntry;
  sender: HrSender;
  tries: SentTries;
  onClose: () => void;
};

/** Another cut a month, or months in which nothing is taken. `skips`: which of the two the window is about; the other one stays as it is. */
export function HrPlanSheet({ opened, skips, sender, onClose }: Props & { skips: boolean }) {
  const form = useHrForm<PlanForm>({ start: planFormOf(opened), isTakenOnce: true, fields: [skips ? 'skipped' : 'monthlyCut', 'reason'] });
  const { values } = form;
  const before = skippedBefore(opened);

  const save = () =>
    form.submit(planProblems(opened, values, skips), async () => {
      if (!(await sender.send<OwedEntry>([opened.id], planRequest(opened, values, skips)))) return STILL_SENDING;
      showToast(OWED_WORDS.planDone);
      onClose();
    });

  return (
    <HrFormSheet title={skips ? OWED_STEPS.SKIP : OWED_STEPS.CUT} subtitle={aboutEntry(opened)} form={form} label="Save" disabled={form.changed !== null || (skips && isSameSkips(opened, values))} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{stillOpenText(opened)}</HrSheetText>
      {skips ? (
        <>
          <HrSheetText>{OWED_WORDS.skipHelp}</HrSheetText>
          <HrCheckList label="Months in which nothing is taken" options={opened.canSkip.map((month) => ({ value: month, text: formatMonth(month) }))} {...form.field('skipped')} />
          {before.length > 0 ? <HrSheetText>{`Skipped before: ${before.map(formatMonth).join(', ')}. That cannot change any more.`}</HrSheetText> : null}
        </>
      ) : <HrMoneyField label="A month" hint={OWED_WORDS.cutHelp} {...form.field('monthlyCut')} />}
      <HrReasonField hint={OWED_WORDS.whoReads} {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** Money that came back outside payroll. It goes by what is open now. */
export function HrPaidBackSheet({ opened, entry, sender, tries, onClose }: Props) {
  const form = useHrForm<PaidBackForm>({ start: newPaidBack(companyToday()), isTakenOnce: true, fields: ['amount', 'paidOn', 'how', 'reference', 'booksAccountId'] });
  const { values, problem: { fields: errors } } = form;
  const needsNumber = values.how !== 'CASH';
  const account = useHrMoneyAccount({ how: values.how, date: values.paidOn });

  async function save() {
    const content = paidBackOf(values, account.sent);
    // It got no answer in an earlier window, and stood there when this one opened: the same once more is another payment.
    const isStored = tries.isLost(content) && isStoredIn(opened, tries.knownOf(content), content);
    const isLost = tries.isLost(content) && !isStored;
    const wrong = { ...paidBackProblems(values, { left: entry.left, isLost }), ...account.wrong };
    // The last try can be stored, and this one has another key.
    if (Object.keys(wrong).length === 0 && tries.hasLost && !isLost && !(await confirmAction(ANOTHER_ONE))) return;
    const isSaved = await form.submit(wrong, async () => {
      if (isStored) tries.settle(content);
      if (!(await tries.send(content, (key) => sender.send<OwedEntry>([opened.id], paidBackRequest(opened.id, content, key)), movesEntered(entry)))) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(`${rupees(sentAmount(values.amount))} recorded as paid back`);
    onClose();
  }

  return (
    <HrFormSheet title={OWED_STEPS.PAID_BACK} subtitle={aboutEntry(opened)} form={form} label="Save" disabled={!account.isReady || sender.isBusy(opened.id)} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{stillOpenText(entry)}</HrSheetText>
      <HrMoneyField label="Amount" {...form.field('amount')} />
      <HrDateField label={OWED_WORDS.paidOn} min={opened.givenOn ?? undefined} max={companyToday()} {...form.field('paidOn')} />
      <HrChoiceField label="How" choices={HOW_CHOICES} {...form.field('how')} />
      {needsNumber ? <HrTextField label={OWED_WORDS.number} maxLength={100} autoCapitalize="characters" autoCorrect={false} {...form.field('reference')} /> : null}
      <HrMoneyAccountField account={account} label="Came to" hint={OWED_WORDS.inBooks} error={errors.booksAccountId} />
      <HrOtherProblems fields={errors} drawn={['amount', 'paidOn', 'how', ...(needsNumber ? ['reference'] : []), ...(account.isAsked ? ['booksAccountId'] : [])]} />
      <HrSheetText tone="info">{OWED_WORDS.onlyOnceThere}</HrSheetText>
    </HrFormSheet>
  );
}

/** Closes it: the rest is given up, or it should never have been entered. */
export function HrCloseSheet({ opened, entry, as, sender, tries, onClose }: Props & { as: 'GIVEN_UP' | 'MISTAKE' }) {
  const form = useHrForm<{ reason: string }>({ start: { reason: '' }, isTakenOnce: true });
  const isMistake = as === 'MISTAKE';
  // Of what was no advance nothing stands in the books.
  const staysInBooks = useMoneyAccounts(!isMistake && opened.kind === 'ADVANCE').data?.inUse === true;
  /** What this person has read and agreed to give up. */
  const [left, setLeft] = useState(opened.left);
  const closing = closingOf(as, form.values.reason, left);
  const isBusy = form.sending || sender.isBusy(opened.id);
  // After a lost answer the own closing may have left nothing open, and nobody else has changed anything then.
  const isOther = !isMistake && !isBusy && !tries.isLost(closing) && paise(entry.left) !== paise(left);

  async function save() {
    const isSaved = await form.submit(closing.reason ? {} : { reason: OWED_WORDS.writeWhy }, async () => {
      // An earlier one without an answer was stored and taken back since: this is another one.
      if (tries.isLost(closing) && isStoredIn(opened, tries.knownOf(closing), closing)) tries.settle(closing);
      if (!(await tries.send(closing, (key) => sender.send<OwedEntry>([opened.id], closeRequest(opened.id, closing, key)), movesEntered(entry)))) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(isMistake ? OWED_WORDS.mistakeDone : OWED_WORDS.givenUpDone);
    onClose();
  }

  return (
    <HrFormSheet
      title={isMistake ? 'Entered by mistake?' : 'Give up the rest?'}
      subtitle={aboutEntry(opened)}
      // Another amount is asked about below, so this window goes on. The sentence of the server stays in it.
      form={isMistake ? form : { ...form, changed: null }}
      label={isMistake ? 'Close it' : 'Give it up'}
      danger
      disabled={isOther || isBusy || (isMistake && form.changed !== null)}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{isMistake ? OWED_WORDS.neverGiven : `${rupees(left)} will not be asked for any more.`}</HrSheetText>
      {staysInBooks ? <HrSheetText>{OWED_WORDS.staysInBooks}</HrSheetText> : null}
      {isOther ? (
        <>
          <HrSheetText tone="warning">{`Now ${rupees(entry.left)} is open. ${tries.hasLost ? OWED_WORDS.lastTry : OWED_WORDS.meanwhile}`}</HrSheetText>
          {isStillOpen(entry) ? <HrButtons><Button label={`Give up ${rupees(entry.left)}`} variant="secondary" size="sm" fullWidth={false} onPress={() => setLeft(entry.left)} /></HrButtons> : null}
        </>
      ) : null}
      <HrReasonField hint={OWED_WORDS.whoReads} {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** Takes back a payment or a closing that was entered. The amount is open again then. */
export function HrTakeBackMoveSheet({ opened, move, sender, tries, onClose }: Props & { move: OwedMove }) {
  // Asked for twice the server does it once.
  const form = useHrForm<{ reason: string }>({ start: { reason: '' }, isTakenOnce: true });
  const { reason } = form.values;

  const save = () =>
    form.submit(reason.trim() ? {} : { reason: OWED_WORDS.writeWhy }, async () => {
      if (!(await sender.send<OwedEntry>([opened.id], takeBackMoveRequest(opened.id, move, reason)))) return STILL_SENDING;
      // For a key that it knows the server would write nothing, although that one does not count any more.
      tries.forget();
      showToast(OWED_WORDS.takenBackDone);
      onClose();
    });

  return (
    <HrFormSheet title="Take it back?" subtitle={`${aboutEntry(opened)}: ${moveText(move)}`} form={form} label="Take back" danger disabled={sender.isBusy(opened.id)} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{`${rupees(move.amount)} is open again then. The entry stays in the list, with your reason.`}</HrSheetText>
      <HrReasonField hint={OWED_WORDS.whoReads} {...form.field('reason')} />
    </HrFormSheet>
  );
}
