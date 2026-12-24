import { useState } from 'react';
import { useStaffPhoneAction, useStaffPhones, type StaffPhone, type StaffPhoneAction } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { useHasHrRole, useHrCan } from '../door/use-hr-can';
import { Badge, Button, Card, CardTitle, LoadProblem } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import type { StatusName } from '../ui/status';

const signedOutLast = (phones: StaffPhone[]) => [...phones.filter((p) => p.state !== 'REMOVED'), ...phones.filter((p) => p.state === 'REMOVED')];

/** For the middle of a sentence. An app that does not tell its phone's name leaves it empty. */
const called = (phone: StaffPhone) => (phone.name ? `“${phone.name}”` : 'the phone without a name');

function badgeOf(phone: StaffPhone, mayApprove: boolean): StatusName {
  if (phone.state === 'APPROVED') return 'phone-in-use';
  if (phone.state === 'REMOVED') return 'phone-signed-out';
  return mayApprove ? 'phone-waiting' : 'waiting';
}

const ACTIONS: Record<StaffPhoneAction, { label: string; busy: string; done: string }> = {
  approve: { label: 'Approve', busy: 'Approving', done: 'Phone approved' },
  'sign-out': { label: 'Sign out', busy: 'Signing out', done: 'Phone signed out' },
};

/**
 * The phones an employee uses the HR app on. The Owner and HR approve a new one, and only the Owner with `ownerApproves`;
 * the server checks that again.
 */
export function PhonesPanel({ employeeId, name, ownerApproves }: { employeeId: string; name: string; ownerApproves: boolean }) {
  const phones = useStaffPhones(employeeId);
  return (
    <Card data-testid="phones-panel">
      <CardTitle>Phones</CardTitle>
      {phones.isError && <div className="px-4 pb-4"><LoadProblem what="list of phones" error={phones.error} onRetry={() => void phones.refetch()} /></div>}
      {/* A failed refresh keeps the phones on screen, under the message. */}
      {(phones.data || !phones.isError) && <Loaded query={phones}>{(data) => <PhoneList phones={data} employeeId={employeeId} name={name} ownerApproves={ownerApproves} />}</Loaded>}
    </Card>
  );
}

function PhoneList({ phones, employeeId, name, ownerApproves }: { phones: StaffPhone[]; employeeId: string; name: string; ownerApproves: boolean }) {
  const mayApprove = useHrCan().approvePhone && !ownerApproves;
  const hasHrRole = useHasHrRole();
  const approvers = ownerApproves ? 'The Owner approves this phone.' : hasHrRole ? 'The Owner or HR approves a new phone.' : 'The Owner approves a new phone.';
  const action = useStaffPhoneAction(employeeId);
  const [asking, setAsking] = useState<{ step: StaffPhoneAction; phone: StaffPhone } | null>(null);
  const oldPhone = phones.find((phone) => phone.state === 'APPROVED' && phone.id !== asking?.phone.id);

  async function onConfirm() {
    if (!asking) return;
    try {
      await action.mutateAsync({ phoneId: asking.phone.id, step: asking.step });
      showActionSuccess({ message: ACTIONS[asking.step].done });
      setAsking(null);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That did not go through') });
    }
  }

  if (phones.length === 0) return <p className="hr-body px-4 pb-4 text-hr-muted">No phone yet. A phone is listed here once the person has used the HR app on it.</p>;
  return (
    <>
      <ul>
        {signedOutLast(phones).map((phone) => (
          <li key={phone.id} className="hr-sub flex flex-wrap items-center justify-between gap-4 border-t border-hr-pressed px-4 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3"><p className="min-w-0 break-words font-semibold">{phone.name || 'Phone without a name'}</p><Badge status={badgeOf(phone, mayApprove)} /></div>
              <p className="hr-foot mt-1 text-hr-muted">First used {formatRegionalDateTime(phone.firstSeenAt)} · Last used {formatRegionalDateTime(phone.lastSeenAt)}</p>
              {phone.state === 'WAITING' && <p className="mt-1">{mayApprove ? `Approve it if ${name} uses this phone now.` : approvers}</p>}
            </div>
            {phone.state !== 'REMOVED' && (
              <div className="flex flex-wrap gap-3">
                {phone.state === 'WAITING' && mayApprove && <Button size="small" aria-label={`Approve ${called(phone)}`} onClick={() => setAsking({ step: 'approve', phone })}>Approve</Button>}
                <Button size="small" look="secondary" aria-label={`Sign out ${called(phone)}`} onClick={() => setAsking({ step: 'sign-out', phone })}>Sign out</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {asking && (
        <Confirm
          title={`${ACTIONS[asking.step].label} ${called(asking.phone)}?`}
          // Two phones of one model have the same name: the day tells them apart.
          subtitle={`${name} · first used ${formatRegionalDateTime(asking.phone.firstSeenAt)}`}
          confirmLabel={ACTIONS[asking.step].label}
          busyLabel={ACTIONS[asking.step].busy}
          cancelLabel="Go back"
          danger={asking.step === 'sign-out'}
          busy={action.isPending}
          onClose={() => setAsking(null)}
          onConfirm={() => void onConfirm()}
        >
          <p className="hr-body">
            {asking.step === 'approve'
              ? `This becomes the phone of ${name}.${oldPhone ? ` The old phone, ${called(oldPhone)}, is signed out of the HR app in your company.` : ''}`
              : 'Only this phone is signed out of the HR app in your company. Other phones and the website stay signed in. If somebody signs in on it again, it waits for approval.'}
          </p>
        </Confirm>
      )}
    </>
  );
}
