import { Stack, useLocalSearchParams } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrEmployeeForm } from '@/components/hr/HrEmployeeForm';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useEmployeeForForm, useEmployeeJob } from '@/hooks/use-hr-employees';
import { usePlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { isReadOnlyPlan, readOnlyWords } from '@/lib/plan-facts';

/** A new staff record, and with an `id` the same form for one who is there already. */
export default function HrEmployeeFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { holds, changePeople } = useHrRights();
  const plan = usePlan();
  const mayEdit = holds('employee:write') && changePeople;
  return (
    <>
      {/* Of somebody who is there already the title has the name, once it is loaded. */}
      {id ? null : <Stack.Screen options={{ title: 'New employee' }} />}
      {!mayEdit ? <Screen><EmptyState icon="lock-closed-outline" title="You can look, but not change" message="Only the Owner and HR can change staff records." /></Screen>
        : isReadOnlyPlan(plan) ? <Screen><EmptyState icon="lock-closed-outline" title="Your workspace is read-only" message={readOnlyWords(plan?.reason ?? null)} /></Screen>
        : id ? <Edit key={id} id={id} /> : <HrEmployeeForm employee={null} hasJobPage={false} />}
    </>
  );
}

/**
 * Loads the full record first: the list has no pay, bank, manager or address, and saving from it would lose them. And whether
 * the company has job histories. When that cannot be known the form has the fields of the job: the server takes them in either case.
 */
function Edit({ id }: { id: string }) {
  const record = useEmployeeForForm(id);
  const job = useEmployeeJob(id);
  // Only the first answer is waited for: when it failed and is asked again, somebody is typing in the form already.
  const isAsked = job.isPending && job.errorUpdateCount === 0;
  if (!record.data && record.isError) return <Screen><ErrorState message={getApiErrorMessage(record.error, 'Could not load this employee.')} onRetry={() => void record.refetch()} /></Screen>;
  if (!record.data || isAsked) return <Screen><DetailSkeleton /></Screen>;
  return (
    <>
      <Stack.Screen options={{ title: `Edit ${record.data.name}` }} />
      <HrEmployeeForm employee={record.data} hasJobPage={!!job.data} />
    </>
  );
}
