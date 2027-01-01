import { useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { COMPANY_TEXT, settingsAddress, settingsTabs, type SettingsTab } from '@/lib/hr/company-settings';
import { hrKeys } from '@/lib/hr/hr-keys';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, spacing } from '@/theme';

/** A page of the settings, with the others beside it, or that the company does not have them. Somebody who may not change them can look. The website's SettingsSwitch and SettingsTabs. */
export function HrSettingsPage({ tab, children }: { tab: SettingsTab; children: ReactNode }) {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {holds('employee:write') ? <Loaded tab={tab}>{children}</Loaded> : <EmptyState icon="lock-closed-outline" message="The settings of HR are for the people who may change staff records." />}
    </Screen>
  );
}

function Loaded({ tab, children }: { tab: SettingsTab; children: ReactNode }) {
  const settings = useHrSettingKeys();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    await queryClient.invalidateQueries({ queryKey: hrKeys.all });
    setPulled(false);
  }

  if (!settings.data) return settings.isError ? <ErrorState message={getApiErrorMessage(settings.error, 'Could not load the settings.')} onRetry={() => void settings.refetch()} /> : <DetailSkeleton />;
  if (settings.data.length === 0) return <EmptyState icon="settings-outline" title={COMPANY_TEXT.offTitle} message={COMPANY_TEXT.off} />;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void refresh()} tintColor={colors.primary} />}
    >
      <View><FilterChips value={tab} onChange={(next) => show(next as SettingsTab, tab)} options={settingsTabs(settings.data)} /></View>
      {children}
    </ScrollView>
  );
}

/** Company and departments take the place of each other, so that going back leads out of the settings. Those of leave are a page beside them. */
function show(next: SettingsTab, now: SettingsTab): void {
  if (next === now) return;
  const address = settingsAddress(next);
  const route = hrRouteFor(address);
  if (route && next !== 'leave') router.replace(route as Href);
  else openHrAddress(address);
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
