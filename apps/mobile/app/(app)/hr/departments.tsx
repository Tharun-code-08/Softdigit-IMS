import { HrDepartments } from '@/components/hr/HrDepartments';
import { HrSettingsPage } from '@/components/hr/HrSettingsPage';

/** The departments of the company: their names, who works in them today, and the archive. */
export default function HrDepartmentsScreen() {
  return (
    <HrSettingsPage tab="departments">
      <HrDepartments />
    </HrSettingsPage>
  );
}
