import { useState } from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrApproveDueFileSheet, HrMoveDueSheet, HrNotApprovedSheet, HrPayDueSheet, HrPfFileSheet, HrTakeBackDuePaymentSheet } from '@/components/hr/HrDueSheets';
import { HrFindings } from '@/components/hr/HrFindings';
import { HrButtons, HrItem, HrLocked, HrNotUpToDate, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrPayFileSheet } from '@/components/hr/HrPayFileSheet';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useDueCorrections, type useHrDues } from '@/hooks/use-hr-pay-dues';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { aboutIn, DUE_FORM_WORDS, listFileAsked, type SentPayment } from '@/lib/hr/due-form';
import { dueLines, dueName, DUE_STATUS, dueSteps, DUE_WORDS, fileName, lastDayText, madeFileText, madeFileTitle, notesAfter, notesBefore, openFileText, paymentText, standsOf, standsText, whyNoPayment, type DueList } from '@/lib/hr/due-text';
import type { Due, DueFile, DuePayment, OpenFile } from '@/lib/hr/due-types';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { rupees } from '@/lib/hr/payroll-format';

/** The window over the page. */
type Asking = { what: 'PAY' | 'MOVE' } | { what: 'TAKE_BACK'; payment: DuePayment } | { what: 'LIST'; list: DueList } | { what: 'MAKE'; file: OpenFile } | { what: 'APPROVED' | 'NOT_APPROVED'; file: DueFile };

/** One due: what it is made of, the challans, for the taxes the lists, and for PF the files for the portal. The website's features/hr/dues/DueDrawer. */
export function HrDue({ due, query }: { due: Due; query: ReturnType<typeof useHrDues> }) {
  const rights = usePayRights();
  const { holds } = useHrRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const [asking, setAsking] = useState<Asking | null>(null);
  /** Here and not in the window, which starts anew each time. */
  const [lastPayment, setLastPayment] = useState<SentPayment | null>(null);
  const steps = dueSteps(due, rights);
  const notes = notesBefore(due, rights.isOwner);
  const close = () => setAsking(null);
  // From the tap until the due is read again.
  const busy = sender.isBusy(due.id);
  const shared = { due, sender, onClose: close };

  return (
    <HrPayScroll>
      <HrNotUpToDate query={query} />
      {notes.ofOwner ? <HrLocked>{notes.ofOwner}</HrLocked> : null}
      {notes.sentBack ? <HrSection warning><HrText>{notes.sentBack}</HrText></HrSection> : null}
      <HrSection title={dueName(due)}>
        {due.state ? <HrStatuses statuses={[DUE_STATUS[due.state]]} /> : <HrText tone="muted">{standsText(standsOf(due))}</HrText>}
        <DetailField label="Last day to pay" value={lastDayText(due)} />
        {due.movedReason ? <DetailField label="Why it was changed" value={due.movedReason} /> : null}
        <View>
          {dueLines(due).map(({ label, amount }, index) => <HrAmountLine key={`${index}:${label}`} label={label} amount={amount} />)}
          {due.waits ? null : <HrAmountLine label="To pay" amount={rupees(due.amount)} isTotal />}
          {due.paid !== null ? <HrAmountLine label="Paid" amount={rupees(due.paid)} /> : null}
        </View>
        {notesAfter(due).map((text) => <HrText key={text} tone="muted">{text}</HrText>)}
        {steps.changes ? (
          <HrButtons>
            {steps.pays ? <Button label={DUE_FORM_WORDS.pay.title} size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'PAY' })} /> : null}
            <Button label={DUE_FORM_WORDS.move.title} variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'MOVE' })} />
          </HrButtons>
        ) : null}
        {rights.readOnly && holds('payroll:manage') ? <HrLocked>Your workspace is read-only, so nothing can be entered or changed here.</HrLocked> : null}
      </HrSection>
      <Payments due={due} changes={steps.changes} busy={busy} onTakeBack={(payment) => setAsking({ what: 'TAKE_BACK', payment })} />
      <Lists lists={steps.lists} onOpen={(list) => setAsking({ what: 'LIST', list })} />
      <Corrections id={due.id} enabled={steps.seesCorrections} />
      <Files due={due} steps={steps} busy={busy} onAsk={setAsking} />
      <HrText tone="muted">{DUE_WORDS.noMoney}</HrText>

      {asking?.what === 'PAY' ? <HrPayDueSheet {...shared} query={query} whyNot={whyNoPayment(due, steps.pays)} last={lastPayment} onLast={setLastPayment} /> : null}
      {asking?.what === 'MOVE' ? <HrMoveDueSheet {...shared} /> : null}
      {asking?.what === 'TAKE_BACK' ? <HrTakeBackDuePaymentSheet {...shared} payment={asking.payment} /> : null}
      {asking?.what === 'MAKE' ? <HrPfFileSheet due={due} query={query} file={asking.file} onClose={close} /> : null}
      {asking?.what === 'APPROVED' ? <HrApproveDueFileSheet {...shared} query={query} file={asking.file} /> : null}
      {asking?.what === 'NOT_APPROVED' ? <HrNotApprovedSheet {...shared} query={query} file={asking.file} /> : null}
      {asking?.what === 'LIST' ? <ListSheet due={due} list={asking.list} isOwner={rights.isOwner} onClose={close} /> : null}
    </HrPayScroll>
  );
}

/** Also those that were taken back, with the reason. */
function Payments({ due: { payments, books }, changes, busy, onTakeBack }: { due: Due; changes: boolean; busy: boolean; onTakeBack: (payment: DuePayment) => void }) {
  if (!payments?.length) return null;
  return (
    <HrSection title="Payments">
      {payments.map((payment, index) => (
        <HrItem key={payment.id} first={index === 0}>
          <HrAmountLine label={`Challan ${payment.challan}`} amount={rupees(payment.amount)} note={paymentText(payment, !!books)} />
          {changes && !payment.takenBack ? (
            payment.newerFirst ? <HrText tone="muted">{DUE_WORDS.newerFirst}</HrText>
              : <Button label={DUE_FORM_WORDS.takeBack.label} variant="ghost" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Take back challan ${payment.challan}`} onPress={() => onTakeBack(payment)} />
          ) : null}
        </HrItem>
      ))}
    </HrSection>
  );
}

/** The people behind a tax or the welfare fund, to type from at the office or the portal. */
function Lists({ lists, onOpen }: { lists: readonly DueList[]; onOpen: (list: DueList) => void }) {
  if (lists.length === 0) return null;
  return (
    <HrSection title={DUE_WORDS.lists}>
      {lists.map((list, index) => (
        <HrItem key={list.placeId ?? list.name} first={index === 0}>
          <HrText tone="strong">{list.name}</HrText>
          <Button label="Excel or CSV" icon="share-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${list.name}: Excel or CSV`} onPress={() => onOpen(list)} />
        </HrItem>
      ))}
      <HrText tone="muted">{DUE_WORDS.aboutLists}</HrText>
    </HrSection>
  );
}

function ListSheet({ due, list, isOwner, onClose }: { due: Due; list: DueList; isOwner: boolean; onClose: () => void }) {
  const { ofOwner } = notesBefore(due, isOwner);
  return <HrPayFileSheet title={DUE_WORDS.lists} about={aboutIn(due, list.name)} follows={[...(due.inOwnersRun > 0 && ofOwner ? [ofOwner] : []), DUE_WORDS.aboutLists]} asked={(format) => listFileAsked(due, list, format)} failed="The list was not made. Try again." onClose={onClose} />;
}

/** What changed after the portal approved a return. */
function Corrections({ id, enabled }: { id: string; enabled: boolean }) {
  const isInFront = useIsFocused();
  const { data, isError, refetch } = useDueCorrections(id, enabled && isInFront);
  if (!enabled) return null;
  const { title, body } = DUE_WORDS.correct;
  return (
    <>
      {data?.length ? (
        <HrSection title={title} warning>
          <HrText>{body}</HrText>
          <HrFindings items={data} />
        </HrSection>
      ) : null}
      {isError ? <StaleNotice message={DUE_WORDS.correctFailed} onRetry={() => void refetch()} /> : null}
    </>
  );
}

/** Of PF: what somebody still has to make, and what was made, the newest first. */
function Files({ due: { openFiles, files }, steps, busy, onAsk }: { due: Due; steps: ReturnType<typeof dueSteps>; busy: boolean; onAsk: (asking: Asking) => void }) {
  if (openFiles.length + files.length === 0) return null;
  return (
    <HrSection title={DUE_WORDS.files}>
      {openFiles.map((file, index) => (
        <HrItem key={fileName(file)} first={index === 0}>
          <HrText tone="strong">{fileName(file)}</HrText>
          <HrText tone="muted">{openFileText(file)}</HrText>
          {steps.makesFiles ? <Button label="Make" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Make: ${fileName(file)}`} onPress={() => onAsk({ what: 'MAKE', file })} /> : null}
        </HrItem>
      ))}
      {files.map((file, index) => (
        <HrItem key={file.id} first={openFiles.length + index === 0}>
          <HrText tone="strong">{madeFileTitle(file)}</HrText>
          <HrText tone="muted">{madeFileText(file)}</HrText>
          {steps.changes ? (
            <Button
              label={file.approvedOn ? DUE_FORM_WORDS.undo.label : 'Approved'}
              variant={file.approvedOn ? 'ghost' : 'secondary'}
              size="sm"
              fullWidth={false}
              disabled={busy}
              accessibilityLabel={`${file.approvedOn ? DUE_FORM_WORDS.undo.label : 'Approved'}: ${madeFileTitle(file)}`}
              onPress={() => onAsk({ what: file.approvedOn ? 'NOT_APPROVED' : 'APPROVED', file })}
            />
          ) : null}
        </HrItem>
      ))}
    </HrSection>
  );
}
