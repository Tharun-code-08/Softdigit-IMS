import { Outlet } from 'react-router-dom';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { ButtonLink, EmptyState } from '../ui/basics';
import { Loaded } from '../ui/page';

/** The pages of the settings, or that they are not switched on. SoftDigit sets the switch. */
export function SettingsSwitch() {
  const settings = useHrSettings();
  return (
    <Loaded query={settings}>
      {(list) => (list
        ? <Outlet />
        : <EmptyState icon="settings" title="Settings are not switched on" body="Once they are switched on for your company, you choose here what happens with a new phone, who stands for HR, and the departments." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />)}
    </Loaded>
  );
}
