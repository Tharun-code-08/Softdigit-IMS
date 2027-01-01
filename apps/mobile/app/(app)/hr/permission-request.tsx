import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrAnswerSheet } from '@/components/hr/HrAnswerSheet';
import { HrCancelSheet } from '@/components/hr/HrCancelSheet';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrNewTimesSheet } from '@/components/hr/HrNewTimesSheet';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRequestPage, HrSteps } from '@/components/hr/HrRequestPage';
import { Button, EmptyState } from '@/components/ui';
import { answersBy, useHrSender } from '@/hooks/use-hr-answers';
import { useHrPermissionRequest } from '@/hooks/use-hr-day';
import { readAgain } from '@/hooks/use-hr-leave';
import { lineKey, lineOfPermission, type HrApproval } from '@/lib/hr/approval-line';
import { companyToday, stampText } from '@/lib/hr/clock';
import { aboutPermission, CHANGE_WORDS, whyPermissionIsFixed } from '@/lib/hr/leave-changes';
import { cancelPermissionRequest, PERMISSION_CHANGES } from '@/lib/hr/leave-requests';
import { deciderText, stepBy } from '@/lib/hr/leave-text';
import { countText, minutesText, permissionStepText, permissionText, timesText } from '@/lib/hr/permission-text';
import type { PermissionDetail } from '@/lib/hr/permission-types';

/** One permission to be away for some of a shift, by its `id`: the answer while it waits, and every change once it is approved. */
export default function HrPermissionRequestScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HrLeaveSwitch>{() => (id ? <Permission key={id} id={id} /> : <EmptyState icon="time-outline" message="This link does not name a permission. Open it from the month." />)}</HrLeaveSwitch>;
}

/** The window over the page. It keeps the request it was opened with: a yes sends back what it shows that it takes. */
type Asking = { what: 'ANSWER'; line: HrApproval; yes: boolean } | { what: 'TIMES' | 'CANCEL'; permission: PermissionDetail };

function Permission({ id }: { id: string }) {
  const query = useHrPermissionRequest(id);
  const sender = useHrSender(PERMISSION_CHANGES);
  const [asking, setAsking] = useState<Asking | null>(null);
  // An answer and a change are never under way together.
  const sendAs = lineKey({ kind: 'PERMISSION', id });
  const busy = sender.isBusy(sendAs);

  function windowOf(open: Asking) {
    const onClose = () => setAsking(null);
    if (open.what === 'ANSWER') return <HrAnswerSheet line={open.line} yes={open.yes} answers={answersBy(sender)} onClose={onClose} />;
    const shared = { read: () => readAgain(query), sendAs, sender, onClose };
    if (open.what === 'TIMES') return <HrNewTimesSheet permission={open.permission} {...shared} />;
    return <HrCancelSheet record={open.permission} about={aboutPermission} words={CHANGE_WORDS.CANCEL_PERMISSION} request={cancelPermissionRequest} {...shared} />;
  }

  return (
    <HrRequestPage
      title="Permission"
      query={query}
      failed="Could not load this permission."
      headOf={(permission) => ({
        person: permission.person, text: timesText(permission), status: permission.status, onlyOwner: permission.onlyOwner,
        fixed: whyPermissionIsFixed(permission, companyToday()),
      })}
      busy={busy}
      onAnswer={(yes) => query.data && setAsking({ what: 'ANSWER', line: lineOfPermission(query.data), yes })}
      actions={(permission) => (permission.canChange ? (
        <HrButtons>
          <Button label="New times" icon="create-outline" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'TIMES', permission })} />
          <Button label="Cancel permission" variant="danger" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'CANCEL', permission })} />
        </HrButtons>
      ) : null)}
      sheet={asking ? windowOf(asking) : null}
    >
      {({ status, count, waitingFor, reason, steps, person }) => (
        <>
          <HrSection title="What it takes">
            <HrText>{status === 'WAITING' ? countText(count) : permissionText(count)}</HrText>
            {waitingFor ? <DetailField label="Waits for" value={deciderText(waitingFor)} /> : null}
            <HrText>{`Reason: “${reason}”`}</HrText>
          </HrSection>
          <HrSteps
            steps={steps.map((step) => ({
              title: permissionStepText(step), by: `${stepBy(step, person.name)}, ${stampText(step.at)}`, comment: step.comment,
              before: step.before && `${timesText(step.before)}, ${minutesText(step.before.minutes, step.before.unpaidMinutes)}`,
            }))}
          />
        </>
      )}
    </HrRequestPage>
  );
}
