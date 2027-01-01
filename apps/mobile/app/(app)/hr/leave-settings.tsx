import { router, type Href } from 'expo-router';
import { HrText } from '@/components/hr/HrParts';
import { HrSettingCards } from '@/components/hr/HrSettingCards';
import { HrSettingsPage } from '@/components/hr/HrSettingsPage';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { LEAVE_SETTING_KEYS } from '@/lib/hr/setting-forms';

/** The settings that leave hangs on. The server sends them only where leave is switched on. Who may not change them can look at them, as on the website. */
export default function HrLeaveSettingsScreen() {
  return (
    <HrSettingsPage tab="leave">
      <LeaveSettings />
    </HrSettingsPage>
  );
}

function LeaveSettings() {
  const { changePeople } = useHrRights();
  const first = useHrSettings().data?.find(({ key }) => key === 'LEAVE_FROM');
  if (!first) return <EmptyState icon="sunny-outline" title="Leave is not switched on" message="Once it is switched on for your company, you choose here on which day leave starts." />;
  return (
    <>
      <HrText tone="muted">When leave starts here, when the leave year starts, what happens when leave is not enough, and who decides about requests. Each change needs a reason, and stands in the change history.</HrText>
      {changePeople && first.now.value === null ? (
        <>
          <HrSheetText tone="info">Look at the leave types first, then set the first day.</HrSheetText>
          <Button label="Open the leave types" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push('/hr/leave-types' as Href)} />
        </>
      ) : null}
      <HrSettingCards keys={LEAVE_SETTING_KEYS} />
    </>
  );
}
