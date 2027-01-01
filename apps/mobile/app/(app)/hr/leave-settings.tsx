import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrText } from '@/components/hr/HrParts';
import { HrSettingCards } from '@/components/hr/HrSettingCards';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { LEAVE_SETTING_KEYS } from '@/lib/hr/setting-forms';
import { colors, spacing } from '@/theme';

/** The settings that leave hangs on. The server sends them only where leave is switched on. Who may not change them can look at them, as on the website. */
export default function HrLeaveSettingsScreen() {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {holds('employee:write') ? <LeaveSettings /> : <EmptyState icon="lock-closed-outline" message="The settings of leave are for the Owner and HR." />}
    </Screen>
  );
}

function LeaveSettings() {
  const { changePeople } = useHrRights();
  const insets = useSafeAreaInsets();
  const { data, isRefetching, refetch } = useHrSettings();
  const first = data?.find(({ key }) => key === 'LEAVE_FROM');
  if (data && !first) return <EmptyState icon="sunny-outline" title="Leave is not switched on" message="Once it is switched on for your company, you choose here on which day leave starts." />;
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.primary} />}
    >
      <HrText tone="muted">When leave starts here, when the leave year starts, what happens when leave is not enough, and who decides about requests. Each change needs a reason, and stands in the change history.</HrText>
      {changePeople && first?.now.value === null ? (
        <>
          <HrSheetText tone="info">Look at the leave types first, then set the first day.</HrSheetText>
          <Button label="Open the leave types" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push('/hr/leave-types' as Href)} />
        </>
      ) : null}
      <HrSettingCards keys={LEAVE_SETTING_KEYS} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
