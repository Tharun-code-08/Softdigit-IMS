import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrAnswersOnly } from '@/components/hr/HrAnswersOnly';
import { HrAnswerSheet } from '@/components/hr/HrAnswerSheet';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrRequestPage, HrSteps } from '@/components/hr/HrRequestPage';
import { EmptyState } from '@/components/ui';
import { useHrAnswers } from '@/hooks/use-hr-answers';
import { useHrPermissionRequest } from '@/hooks/use-hr-day';
import { lineOfPermission, type HrApproval } from '@/lib/hr/approval-line';
import { stampText } from '@/lib/hr/clock';
import { deciderText, stepBy } from '@/lib/hr/leave-text';
import { countText, minutesText, permissionStepText, permissionText, timesText } from '@/lib/hr/permission-text';

/** One request for permission to be away for some of a shift, by its `id`, and the answer while it waits. */
export default function HrPermissionRequestScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HrAnswersOnly>{id ? <Permission key={id} id={id} /> : <EmptyState icon="time-outline" message="This link does not name a permission. Open it from Approvals." />}</HrAnswersOnly>;
}

function Permission({ id }: { id: string }) {
  const query = useHrPermissionRequest(id);
  const answers = useHrAnswers();
  /** The window keeps the request it was opened with: a yes sends back what it shows that it takes. */
  const [asking, setAsking] = useState<{ line: HrApproval; yes: boolean } | null>(null);
  return (
    <HrRequestPage
      title="Permission"
      query={query}
      failed="Could not load this permission."
      headOf={(permission) => ({
        person: permission.person, text: timesText(permission), status: permission.status, onlyOwner: permission.onlyOwner,
        changing: permission.status === 'APPROVED' && permission.canChange ? 'New times and cancelling are on the website for now.' : null,
      })}
      busy={answers.isBusy({ kind: 'PERMISSION', id })}
      onAnswer={(yes) => query.data && setAsking({ line: lineOfPermission(query.data), yes })}
      sheet={asking ? <HrAnswerSheet line={asking.line} yes={asking.yes} answers={answers} onClose={() => setAsking(null)} /> : null}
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
