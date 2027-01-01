import { HrRow } from '@/components/hr/HrLinks';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrSettingCards } from '@/components/hr/HrSettingCards';
import { HrSettingsPage } from '@/components/hr/HrSettingsPage';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useNeedsRolesPage } from '@/hooks/use-hr-roles';
import { COMPANY_SETTING_KEYS, COMPANY_TEXT } from '@/lib/hr/company-settings';

/** The rules of HR for the whole company, and the way to the settings that have a page of their own. */
export default function HrCompanySettingsScreen() {
  return (
    <HrSettingsPage tab="company">
      <HrText tone="muted">{COMPANY_TEXT.intro}</HrText>
      <HrSettingCards keys={COMPANY_SETTING_KEYS} />
      <Elsewhere />
    </HrSettingsPage>
  );
}

function Elsewhere() {
  const hasShops = useHrAttendanceOn(useHrRights().holds('employee:read')).data === true;
  const hasRoles = useNeedsRolesPage();
  if (!hasShops && !hasRoles) return null;
  return (
    <HrSection title="On their own pages">
      {hasShops ? <HrRow title="Shops and check-in rules" to="/hr/roster/shops" /> : null}
      {hasRoles ? <HrRow title="Roles" to="/hr/settings/roles" /> : null}
    </HrSection>
  );
}
