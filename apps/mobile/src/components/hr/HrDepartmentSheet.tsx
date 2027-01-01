import { HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { readDepartments } from '@/hooks/use-hr-employees';
import { useHrForm } from '@/hooks/use-hr-form';
import { NotSentError } from '@/lib/errors';
import { aboutName, departmentFormOf, departmentProblems, departmentRequest, type DepartmentForm } from '@/lib/hr/department-form';
import type { Department } from '@/lib/hr/employee-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

async function departmentNow(id: string): Promise<Department> {
  const department = (await readDepartments()).find((one) => one.id === id);
  if (!department) throw new NotSentError('This department is not there any more. Close this and look at the list.');
  return department;
}

/** A new department, or the name and the code of one that is there. */
export function HrDepartmentSheet({ department: opened, sender, onClose }: { department: Department | null; sender: HrSender; onClose: () => void }) {
  const form = useHrForm<DepartmentForm>({
    start: departmentFormOf(opened),
    isTakenOnce: opened?.version !== undefined,
    ...(opened ? { read: async () => departmentFormOf(await departmentNow(opened.id)) } : {}),
    fields: ['name', 'code'],
  });
  const { values } = form;

  const save = () =>
    form.submit(departmentProblems(values), async () => {
      const sent = await sender.send([opened?.id ?? 'new'], departmentRequest(values)).catch((error: unknown) => {
        throw aboutName(error);
      });
      if (!sent) return STILL_SENDING;
      showToast(opened ? 'Department saved' : 'Department added');
      onClose();
    });

  return (
    <HrFormSheet title={opened ? 'Edit department' : 'Add department'} subtitle={values.department?.name} form={form} label={opened ? 'Save' : 'Add department'} onSave={() => void save()} onClose={onClose}>
      <HrTextField label="Name" placeholder="Enter a name" maxLength={100} autoCapitalize="words" {...form.field('name')} />
      <HrTextField label="Short code" hint="Only if you use one, such as OPS." maxLength={20} autoCapitalize="characters" autoCorrect={false} {...form.field('code')} />
    </HrFormSheet>
  );
}
