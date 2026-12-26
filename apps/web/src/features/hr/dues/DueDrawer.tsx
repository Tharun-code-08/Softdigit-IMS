import { useState } from 'react';
import { useApproveDueFile, useDueCorrections, type Due, type DueFile, type DuePayment, type OpenFile } from '@/hooks/use-dues';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { formatDate, formatMonth } from '../data/dates';
import { people, rupees } from '../payroll/payroll-format';
import { Badge, Banner, Button, DetailList, DetailRow, Note } from '../ui/basics';
import { Drawer } from '../ui/dialogs';
import { DUE_STATUS, dueName, fileName, listsOf, ownersNote } from './due-text';
import { DueLists } from './DueLists';
import { ApproveFileDialog, Findings, MakeFileDialog, MoveDueDialog, PayDueDialog, TakeBackPaymentDialog } from './DueDialogs';

type Open = { window: 'pay' | 'move' } | { window: 'back'; payment: DuePayment } | { window: 'make'; file: OpenFile } | { window: 'approve'; file: DueFile } | null;
const BOX = 'rounded-hr-control border border-hr-line';
const ROW = 'flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0';

/** `hasBooks`: the books are in use, so a payment without an entry has to say so. */
function paymentText({ paidOn, interest, fee, by, account, staysOpen }: DuePayment, hasBooks: boolean): string {
  const more = [Number(interest) > 0 && `${rupees(interest)} interest`, Number(fee) > 0 && `${rupees(fee)} fee`].filter(Boolean).join(' and ');
  return `Paid on ${formatDate(paidOn)}${more && `, and ${more}`}. Entered by ${by}${account ? `. In the books, paid from ${account}${staysOpen ? `. ${rupees(staysOpen)} of it is professional tax that no salary took, and stays open there on the account for professional tax` : ''}` : hasBooks ? '. Not in the books' : ''}`;
}

/** One due: what it is made of, the challans, for PF the files for the portal, and for the taxes the lists. */
export function DueDrawer({ due, onClose }: { due: Due; onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState<Open>(null);
  const undo = useApproveDueFile(due.id);
  const canManage = hasPermission(user, 'payroll:manage');
  // The file has the whole PF number of each person.
  const canMakeFiles = canManage && hasPermission(user, 'employee:private');
  const corrections = useDueCorrections(due.id, hasPermission(user, 'employee:private') && due.files.some(({ approvedOn }) => approvedOn));
  const note = ownersNote(due.inOwnersRun, isOwnerUser(user));
  const close = () => setOpen(null);

  async function notApproved(file: DueFile) {
    try {
      await undo.mutateAsync({ fileId: file.id, approvedOn: null });
      showActionSuccess({ message: 'The return is not marked as approved any more' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That was not saved. Try again.') });
    }
  }

  return (
    <Drawer title={dueName(due)} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {note && <Note icon="lock">{note}</Note>}
      {due.waits && <Note icon="info">{due.kind === 'PF' || due.kind === 'ESI' ? 'The run of this month' : 'The run that it came from'} was sent back. What has to be paid is here again once the run is approved. What was paid and filed before stays.</Note>}
      {!note && !due.payments && <Note icon="lock">What was paid for this is with the Owner, who also enters payments.</Note>}
      <DetailList>
        <DetailRow label="Last day to pay">{due.dueOn ? formatDate(due.dueOn) : 'Not known'}</DetailRow>
        {due.movedReason && <DetailRow label="Why it was changed">{due.movedReason}</DetailRow>}
        {due.lines.map(({ name, amount, dueOn }) => <DetailRow key={`${name} ${dueOn ?? ''}`} label={dueOn ? `${name}, by ${formatDate(dueOn)}` : name}>{rupees(amount)}</DetailRow>)}
        {!due.waits && <DetailRow label="To pay">{rupees(due.amount)}</DetailRow>}
        {due.paid !== null && <DetailRow label="Paid">{rupees(due.paid)}</DetailRow>}
        {due.state && <DetailRow label="State"><Badge status={DUE_STATUS[due.state]} /></DetailRow>}
      </DetailList>
      {due.takenBefore && <Note icon="info">Tax that was taken before {formatMonth(due.takenBefore)} is not in this amount.</Note>}
      {due.kind === 'PROFESSIONAL_TAX' && <Note icon="info">The company pays its own professional tax for each shop as well. Its amount is not known here.</Note>}
      {due.kind === 'INCOME_TAX' && <Note icon="info">Pay counts for the month in which it was paid. Until its payment is entered, it counts for the one in which it is due.</Note>}
      {canManage && (
        <div className="flex flex-wrap gap-3">
          {due.payments && !due.waits && <Button size="small" onClick={() => setOpen({ window: 'pay' })}>Enter a payment</Button>}
          <Button size="small" look="secondary" onClick={() => setOpen({ window: 'move' })}>Change the last day</Button>
        </div>
      )}
      {due.payments && due.payments.length > 0 && (
        <section>
          <h3 className="hr-headline mb-3">Payments</h3>
          <ul className={BOX}>
            {due.payments.map((payment) => (
              <li key={payment.id} className={ROW}>
                <div className="min-w-0 flex-1">
                  <p className="hr-body-medium break-words">Challan {payment.challan}</p>
                  <p className="hr-foot text-hr-muted">{payment.takenBack ? `Taken back by ${payment.takenBack.by} on ${formatRegionalDate(payment.takenBack.at)}: ${payment.takenBack.reason}` : paymentText(payment, !!due.books)}</p>
                  {canManage && payment.newerFirst && <p className="hr-foot text-hr-muted">Take back the newer payment first.</p>}
                </div>
                <span className="hr-body-medium shrink-0">{rupees(payment.amount)}</span>
                {canManage && !payment.takenBack && <Button look="tertiary" size="small" disabled={payment.newerFirst} aria-label={`Take back challan ${payment.challan}`} onClick={() => setOpen({ window: 'back', payment })}>Take back</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {canMakeFiles && !due.waits && listsOf(due).length > 0 && <DueLists due={due} />}
      {!!corrections.data?.length && <><Banner tone="warning" title="Correct this at the portal" message="It changed after the return was approved, and no file can put it right." /><Findings items={corrections.data} /></>}
      {corrections.isError && <Note icon="info">Whether something in an approved return has to be corrected could not be looked up. Load the page again.</Note>}
      {(due.openFiles.length > 0 || due.files.length > 0) && (
        <section>
          <h3 className="hr-headline mb-3">Files for the portal</h3>
          <ul className={BOX}>
            {due.openFiles.map((file) => (
              <li key={fileName(file)} className={ROW}>
                <div className="min-w-0 flex-1">
                  <p className="hr-body-medium">{fileName(file)}</p>
                  <p className="hr-foot text-hr-muted">{people(file.people)} in no approved return yet{file.what === 'ARREARS' ? ' with all of their amounts' : ''}</p>
                </div>
                {canMakeFiles && <Button look="secondary" size="small" aria-label={`Make: ${fileName(file)}`} onClick={() => setOpen({ window: 'make', file })}>Make</Button>}
              </li>
            ))}
            {due.files.map((file) => (
              <li key={file.id} className={ROW}>
                <div className="min-w-0 flex-1">
                  <p className="hr-body-medium">{fileName(file)}{file.people !== null && `, ${people(file.people)}`}</p>
                  <p className="hr-foot text-hr-muted">Made by {file.by} on {formatRegionalDate(file.at)}. {file.approvedOn ? `The return was approved on ${formatDate(file.approvedOn)}.` : 'The return is not approved yet.'}</p>
                </div>
                {canManage && (file.approvedOn
                  ? <Button look="tertiary" size="small" busy={undo.isPending && 'Saving'} onClick={() => void notApproved(file)}>Not approved</Button>
                  : <Button look="secondary" size="small" onClick={() => setOpen({ window: 'approve', file })}>Approved</Button>)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {open?.window === 'pay' && <PayDueDialog due={due} onClose={close} />}
      {open?.window === 'move' && <MoveDueDialog due={due} onClose={close} />}
      {open?.window === 'back' && <TakeBackPaymentDialog due={due} payment={open.payment} onClose={close} />}
      {open?.window === 'make' && <MakeFileDialog due={due} file={open.file} onClose={close} />}
      {open?.window === 'approve' && <ApproveFileDialog due={due} file={open.file} onClose={close} />}
    </Drawer>
  );
}
