import { useState } from 'react';
import { Stack } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrDepartmentSheet } from '@/components/hr/HrDepartmentSheet';
import { HrYesNoField } from '@/components/hr/HrFields';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, IconButton } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { DEPARTMENTS_CHANGED, useDepartments } from '@/hooks/use-hr-employees';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { archiveRequest, DEPARTMENTS_TEXT as TEXT } from '@/lib/hr/department-form';
import type { Department } from '@/lib/hr/employee-types';
import { people } from '@/lib/hr/payroll-format';
import { saveProblem } from '@/lib/hr/save-problem';

/** The departments of the company. `archived=yes` in the address shows those in the archive too. The website's DepartmentsPage. */
export function HrDepartments() {
  const { changePeople, holds } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const mayChange = changePeople && holds('employee:write') && !readOnly;
  const { asked, change } = useHrAddress({ archived: ['yes'] });
  const query = useDepartments();
  const sender = useHrSender(DEPARTMENTS_CHANGED);
  const { refusal, refuse, next } = useHrRefusals('Departments');
  const [editing, setEditing] = useState<Department | 'NEW' | null>(null);
  const { data: all } = query;
  const showsArchived = asked.archived === 'yes';
  const shown = (all ?? []).filter(({ isActive }) => showsArchived || isActive);
  const add = () => setEditing('NEW');

  async function setInArchive(department: Department, archived: boolean) {
    try {
      if (await sender.send([department.id], archiveRequest(department, archived))) showToast(archived ? 'Department archived' : 'Department restored');
    } catch (error) {
      refuse(department.name, saveProblem(error).window);
    }
  }

  return (
    <>
      <Stack.Screen options={{ headerRight: mayChange ? () => <IconButton icon="add" variant="plain" accessibilityLabel="Add department" onPress={add} /> : undefined }} />
      <HrText tone="muted">{TEXT.intro}</HrText>
      <HrNotUpToDate query={query} />
      {!all ? (query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the departments.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />) : null}
      {all?.some(({ isActive }) => !isActive) ? <HrYesNoField label="Show archived departments" value={showsArchived} onChange={(isOn) => change({ archived: isOn ? 'yes' : undefined })} /> : null}
      {all && shown.length === 0 ? (
        <EmptyState icon="people-outline" title={all.length > 0 ? TEXT.noneInUse : TEXT.none} message={mayChange ? TEXT.addOne : TEXT.nobodyAdded} {...(mayChange ? { actionLabel: 'Add department', onAction: add } : {})} />
      ) : null}
      {shown.map((department) => {
        const { id, name, code, isActive, people: count } = department;
        const isBusy = sender.isBusy(id);
        return (
          <HrFoldedRow
            key={id}
            title={name}
            text={`Work here today: ${people(count ?? 0)}`}
            statuses={isActive ? [] : ['archived']}
            facts={[{ label: 'Code', value: code || 'None' }]}
          >
            {mayChange ? (
              <>
                <Button label="Edit" icon="create-outline" variant="secondary" size="sm" fullWidth={false} disabled={isBusy} accessibilityLabel={`Edit ${name}`} onPress={() => setEditing(department)} />
                <Button label={isActive ? 'Archive' : 'Restore'} variant="secondary" size="sm" fullWidth={false} loading={isBusy} accessibilityLabel={`${isActive ? 'Archive' : 'Restore'} ${name}`} onPress={() => void setInArchive(department, isActive)} />
              </>
            ) : null}
          </HrFoldedRow>
        );
      })}
      {editing ? <HrDepartmentSheet department={editing === 'NEW' ? null : editing} sender={sender} onClose={() => setEditing(null)} /> : null}
      {refusal && !editing ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}
