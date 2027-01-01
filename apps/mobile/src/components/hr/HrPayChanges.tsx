import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrList } from '@/components/hr/HrList';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState } from '@/components/ui';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { usePayChanges, usePayRights } from '@/hooks/use-hr-payroll';
import { useHrWindow } from '@/hooks/use-hr-window';
import { useWholeList } from '@/hooks/use-whole-list';
import { askedText, CHANGE_WORDS, isLateAccount, titleOf, yesText } from '@/lib/hr/change-words';
import { companyToday } from '@/lib/hr/clock';
import { PAY_CHANGES } from '@/lib/hr/hr-keys';
import { returnToHrAddress } from '@/lib/hr/open-page';
import { changedPage, changeFacts, moreToKnow, noRequest, outdatedText, overText, OWN_CHANGE, WAITING_WORDS, yesRequest } from '@/lib/hr/pay-change-steps';
import type { PayChange } from '@/lib/hr/pay-types';
import { offText } from '@/lib/hr/payroll-pages';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Long enough to read why a window closed without a decision. */
const WHY_MS = 6_000;
const idOf = ({ id }: PayChange) => id;

/** Every change of pay and accounts that counts only once the Owner has said yes, the oldest first. Inside HrNewPayroll, which lets in only the Owner. */
export function HrPayChanges() {
  const query = usePayChanges();
  const { changes: mayDecide, readOnly } = usePayRights();
  const sender = useHrSender(PAY_CHANGES);
  // Here and not on the card: that one goes once it is decided, and the window still has to say so.
  const [open, setOpen] = useState<{ change: PayChange; isYes: boolean } | null>(null);
  const listed = query.data ?? [];
  const list = useWholeList(query, listed, idOf);
  // Switched off since the page was opened. What waits then goes on waiting, so this page may not say that nothing does.
  if (query.data === null) {
    const { title, body } = offText('changes');
    return <EmptyState icon="document-text-outline" title={title} message={body} actionLabel="Open payroll" onAction={() => returnToHrAddress('/hr/payroll')} />;
  }
  const disabled = sender.busy || query.isRefetchError;
  const sheetOf = (change: PayChange): SheetProps => ({ change, outdated: outdatedText(change, listed), isOld: query.isRefetchError, sender, onClose: () => setOpen(null) });
  return (
    <>
      <HrList
        list={list}
        about="what waits for you"
        part="changes"
        header={readOnly ? <HrLocked>Your workspace is read-only, so nothing can be decided here.</HrLocked> : <HrText tone="muted">{WAITING_WORDS.about}</HrText>}
        empty={{ icon: 'checkmark-circle-outline', title: WAITING_WORDS.none, message: WAITING_WORDS.noneYet }}
        renderItem={(change) => <ChangeCard change={change} disabled={disabled} onDecide={mayDecide ? (isYes) => setOpen({ change, isYes }) : undefined} />}
      />
      {open?.isYes === true ? <YesSheet {...sheetOf(open.change)} /> : null}
      {open?.isYes === false ? <NoSheet {...sheetOf(open.change)} /> : null}
    </>
  );
}

const MoreToKnow = ({ change }: { change: PayChange }) => moreToKnow(change).map(({ text, warns }) => <HrSheetText key={text} tone={warns ? 'warning' : 'info'}>{text}</HrSheetText>);

/** `onDecide` is left out for whoever may only look. */
function ChangeCard({ change, disabled, onDecide }: { change: PayChange; disabled: boolean; onDecide?: (isYes: boolean) => void }) {
  const title = titleOf(change);
  return (
    <HrSection title={title}>
      {changeFacts(change).map(([label, value]) => <DetailField key={label} label={label} value={value || 'None'} />)}
      <HrText tone="muted">{askedText(change)}</HrText>
      <MoreToKnow change={change} />
      {isLateAccount(change, companyToday()) ? <HrSheetText tone="info">{CHANGE_WORDS.accountDayHasPassed}</HrSheetText> : null}
      <HrRow {...changedPage(change)} />
      {onDecide ? (
        <HrButtons>
          <Button label="Yes" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`Yes: ${title}`} onPress={() => onDecide(true)} />
          <Button label="No" variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`No: ${title}`} onPress={() => onDecide(false)} />
        </HrButtons>
      ) : null}
    </HrSection>
  );
}

type SheetProps = {
  /** As it was on the page when the window opened. */
  change: PayChange;
  /** Why it cannot be decided any more by now. Null: it can. */
  outdated: string | null;
  /** The list could not be read again, so nobody knows whether this is how it stands. */
  isOld: boolean;
  sender: HrSender;
  onClose: () => void;
};
/** Sends the yes or the no. When somebody was faster, or the change does something else by now, the window closes and says so: the list behind it is read again already. */
async function decide({ change, sender, onClose }: SheetProps, isYes: boolean, reason = ''): Promise<string | void> {
  try {
    const sent = await sender.send<unknown>([change.id], isYes ? yesRequest(change) : noRequest(change, reason));
    if (!sent) return STILL_SENDING;
    showToast(isYes ? CHANGE_WORDS.saidYes : CHANGE_WORDS.saidNo);
  } catch (error) {
    const over = overText(error);
    if (!over) throw error;
    showToast(over, 'error', WHY_MS);
  }
  onClose();
}

/** What the yes does is said once more before it: whose pay, from when, and what becomes of other pay. */
function YesSheet(props: SheetProps) {
  const { change, outdated, isOld, onClose } = props;
  const { problem, unknown, sending, submit } = useHrWindow([], { noAnswer: WAITING_WORDS.noAnswer });
  // While it is on its way the list can be read again without it.
  const old = sending ? null : outdated && unknown ? `${outdated} ${OWN_CHANGE}` : outdated;
  return (
    <HrSheet
      title={`Say yes: ${titleOf(change)}?`}
      busy={sending}
      endIsNew={problem.window || (old ?? false)}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={WAITING_WORDS.yes} size="sm" loading={sending} disabled={old !== null || isOld} onPress={() => void submit({}, () => decide(props, true))} />
        </>
      }
    >
      <HrSheetText>{yesText(change, companyToday())}</HrSheetText>
      <MoreToKnow change={change} />
      {old ? <HrSheetText tone="problem">{old}</HrSheetText> : problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

function NoSheet(props: SheetProps) {
  const { change, outdated, isOld, onClose } = props;
  const form = useHrForm({ start: { reason: '' }, isTakenOnce: true });
  const { reason } = form.values;
  const old = form.sending ? null : outdated && form.unknown ? `${outdated} ${OWN_CHANGE}` : outdated;
  const save = () => form.submit(reason.trim() ? {} : { reason: WAITING_WORDS.writeWhyNot }, () => decide(props, false, reason));
  return (
    <HrFormSheet title={`Say no: ${titleOf(change)}?`} form={form} label={WAITING_WORDS.no} danger disabled={old !== null || isOld} endIsNew={old ?? undefined} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{CHANGE_WORDS.staysAsItIs}</HrSheetText>
      <HrReasonField hint={WAITING_WORDS.whoReads} {...form.field('reason')} />
      {old ? <HrSheetText tone="problem">{old}</HrSheetText> : null}
    </HrFormSheet>
  );
}
