import { useState } from 'react';
import { useConfirmPayChange, usePayChanges, useRefusePayChange, type PayChange } from '@/hooks/use-pay-changes';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../../data/dates';
import { saveProblem } from '../../roster/save-problem';
import { Banner, Button, ButtonLink, Card, CardTitle, DetailRow, EmptyState, Note, TextLink } from '../../ui/basics';
import { Confirm, focusCard } from '../../ui/dialogs';
import { TextArea } from '../../ui/fields';
import { Loaded, PageHeader } from '../../ui/page';
import { askedText, CHANGE_WORDS, isLateAccount, isMistake, leftText, otherText, titleOf, whatOf, yesText } from '../change-words';
import { companyToday } from '../payroll-format';
import { PayrollTabs } from '../PayrollTabs';
import { SetupWindow, useSetupForm } from '../setup/setup-window';

/** Every change of pay and accounts that counts only once the Owner has said yes. */
export function PayChangesPage() {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Waiting for you' }]} title="Waiting for you" subtitle="Changes of pay and accounts that count only once the Owner has said yes." />
      <PayrollTabs />
      {isOwner ? <Waiting /> : <EmptyState icon="lock" title="This page is for the Owner" body="Only the Owner decides about changes of pay and accounts." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />}
    </>
  );
}

type Open = { change: PayChange; isYes: boolean };

function Waiting() {
  const query = usePayChanges();
  // Here and not on the card: that one goes once it is decided, and the window still has to say so.
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  return (
    <section tabIndex={-1} aria-label="Changes that wait" className="flex flex-col gap-5 outline-none">
      <Loaded query={query}>
        {(changes) => {
          // What waits then goes on waiting, so this page may not say that nothing does.
          if (!changes) return <EmptyState icon="file" title="The new payroll is not switched on" body="Changes that wait for you stand here once it is switched on for your company." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
          return changes.length
            ? changes.map((change) => <ChangeCard key={change.id} change={change} onDecide={(isYes) => setOpen({ change, isYes })} />)
            : <EmptyState icon="check-circle" title="Nothing waits for you." body="When HR changes pay or an account and it has to wait, it stands here." />;
        }}
      </Loaded>
      {open?.isYes && <YesDialog change={open.change} onClose={close} />}
      {open && !open.isYes && <NoDialog change={open.change} onClose={close} />}
    </section>
  );
}

/** What the request itself does not say: that the person has left, and what a yes does to other pay. */
function MoreToKnow({ change }: { change: PayChange }) {
  const left = leftText(change);
  return (
    <>
      {left && <Note icon="info">{left}</Note>}
      {change.others.map((other) => <Note key={`${other.from} ${other.effect}`} icon={other.effect === 'STAYS' ? 'info' : 'warning'}>{otherText(other)}</Note>)}
    </>
  );
}

function ChangeCard({ change, onDecide }: { change: PayChange; onDecide: (isYes: boolean) => void }) {
  const { kind, employee, now, next, day, until } = change;
  const tab = kind === 'BANK' || kind === 'UPI' ? 'bank' : 'salary';
  const decide = (isYes: boolean, target: HTMLElement) => { focusCard(target); onDecide(isYes); };
  return (
    <Card aria-label={titleOf(change)}>
      <CardTitle action={(
        <span className="flex gap-3">
          <Button size="small" onClick={(event) => decide(true, event.currentTarget)}>Yes</Button>
          <Button look="secondary" size="small" onClick={(event) => decide(false, event.currentTarget)}>No</Button>
        </span>
      )}
      >
        {whatOf(change)} of <TextLink to={`/hr/employees/${encodeURIComponent(employee.id)}?tab=${tab}`}>{employee.name}</TextLink> ({employee.employeeCode})
      </CardTitle>
      <dl className="border-t border-hr-pressed">
        <DetailRow label="Now">{now}</DetailRow>
        <DetailRow label="New">{next}</DetailRow>
        <DetailRow label={kind === 'PAY_END' && !isMistake(change) ? 'Last day' : 'From'}>{formatDate(day)}</DetailRow>
        {until && <DetailRow label="To">{formatDate(until)}</DetailRow>}
      </dl>
      <div className="flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="hr-foot text-hr-muted wrap-anywhere">{askedText(change)}</p>
        <MoreToKnow change={change} />
        {isLateAccount(change, companyToday()) && <Note icon="info">{CHANGE_WORDS.accountDayHasPassed}</Note>}
      </div>
    </Card>
  );
}

const isDecided = (error: unknown) => getApiErrorCode(error) === 'CHANGE_DECIDED';
/** The list behind is loaded again already, so there is nothing left to do in the window. */
function closeWith(message: string, onClose: () => void) {
  showActionError({ message });
  onClose();
}

function YesDialog({ change, onClose }: { change: PayChange; onClose: () => void }) {
  const confirm = useConfirmPayChange();
  const [problem, setProblem] = useState('');
  async function submit() {
    setProblem('');
    try {
      await confirm.mutateAsync({ id: change.id, seen: change.seen });
      showActionSuccess({ message: CHANGE_WORDS.saidYes });
      onClose();
    } catch (err: unknown) {
      if (isDecided(err)) closeWith(CHANGE_WORDS.decided, onClose);
      else if (getApiErrorCode(err) === 'CHANGE_LOOKS_DIFFERENT') closeWith(CHANGE_WORDS.looksDifferent, onClose);
      else setProblem(saveProblem(err, []).window);
    }
  }
  return (
    <Confirm title={`Say yes: ${titleOf(change)}?`} confirmLabel="Yes, change it" busyLabel="Changing" busy={confirm.isPending} onClose={onClose} onConfirm={() => void submit()}>
      <p className="hr-body wrap-anywhere">{yesText(change, companyToday())}</p>
      <MoreToKnow change={change} />
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}

function NoDialog({ change, onClose }: { change: PayChange; onClose: () => void }) {
  const form = useSetupForm(useRefusePayChange(), onClose);
  const [reason, setReason] = useState('');
  async function submit() {
    const refusal = await form.submit({ id: change.id, reason: reason.trim() }, { done: CHANGE_WORDS.saidNo, fields: ['reason'], wrong: { ...(!reason.trim() && { reason: 'Write why not.' }) } });
    if (isDecided(refusal)) closeWith(CHANGE_WORDS.decided, onClose);
  }
  return (
    <SetupWindow title={`Say no: ${titleOf(change)}?`} form={form} save="Say no" saving="Saving" danger onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body wrap-anywhere">{CHANGE_WORDS.staysAsItIs}</p>
      <TextArea label="Reason" helper="HR reads it on the page of the person for 30 days, and in the change history." maxLength={500} value={reason} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}
