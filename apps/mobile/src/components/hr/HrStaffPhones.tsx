import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrButtons, HrItem, HrNotUpToDate, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { loginPath, useStaffPhones } from '@/hooks/use-hr-logins';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { phoneQuestion } from '@/lib/hr/answer-text';
import { stampText } from '@/lib/hr/clock';
import type { PhoneStep } from '@/lib/hr/line-actions';
import { approvalText, NO_PHONE, phoneStatus, signedOutLast } from '@/lib/hr/login-text';
import type { StaffPhone } from '@/lib/hr/login-types';

/** The phones somebody uses the HR app on. The Owner and HR approve a new one, and only the Owner with `ownerApproves`. The website's PhonesPanel. */
export function HrStaffPhones({ employeeId, name, ownerApproves }: { employeeId: string; name: string; ownerApproves: boolean }) {
  const { approvePhone, hasHrRole } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const query = useStaffPhones(employeeId);
  const sender = useHrSender(STAFF_CHANGED);
  const [asking, setAsking] = useState<{ step: PhoneStep; phone: StaffPhone } | null>(null);
  const { data: phones } = query;
  const mayApprove = approvePhone && !ownerApproves && !readOnly;
  const inUse = phones?.find(({ id, state }) => state === 'APPROVED' && id !== asking?.phone.id);
  const question = asking && phoneQuestion({ name, phone: { ...asking.phone, old: inUse ? { name: inUse.name } : null } }, asking.step);

  return (
    <HrSection title="Phones">
      <HrNotUpToDate query={query} />
      {!phones ? (query.isError ? <StaleNotice message="Could not load the list of phones." onRetry={() => void query.refetch()} /> : <HrText tone="muted">Loading the phones</HrText>) : null}
      {phones?.length === 0 ? <HrText tone="muted">{NO_PHONE}</HrText> : null}
      {signedOutLast(phones ?? []).map((phone, index) => (
        <HrItem key={phone.id} first={index === 0}>
          <HrText tone="strong">{phone.name || 'Phone without a name'}</HrText>
          <HrStatus status={phoneStatus(phone, mayApprove)} />
          <HrText tone="muted">{`First used ${stampText(phone.firstSeenAt)} · Last used ${stampText(phone.lastSeenAt)}`}</HrText>
          {phone.state === 'WAITING' ? <HrText>{readOnly ? 'Your workspace is read-only, so this phone cannot be approved.' : approvalText(name, { mayApprove, ownerApproves, hasHrRole })}</HrText> : null}
          {phone.state !== 'REMOVED' ? (
            <HrButtons>
              {phone.state === 'WAITING' && mayApprove ? <Button label="Approve" size="sm" fullWidth={false} disabled={sender.busy} accessibilityLabel={`Approve ${phone.name || 'the phone without a name'}`} onPress={() => setAsking({ step: 'approve', phone })} /> : null}
              {/* Also after the plan has ended, as it shuts somebody out. */}
              <Button label="Sign out" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} accessibilityLabel={`Sign out ${phone.name || 'the phone without a name'}`} onPress={() => setAsking({ step: 'sign-out', phone })} />
            </HrButtons>
          ) : null}
        </HrItem>
      ))}
      {asking && question ? (
        <HrActionSheet
          title={question.title}
          about={name}
          follows={question.message.split('\n\n')}
          label={question.label}
          danger={asking.step === 'sign-out'}
          done={question.done}
          busy={sender.busy}
          save={async () => ((await sender.send([employeeId], { path: loginPath(employeeId, `phones/${encodeURIComponent(asking.phone.id)}/${asking.step}`) })) ? { problem: null } : null)}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </HrSection>
  );
}
