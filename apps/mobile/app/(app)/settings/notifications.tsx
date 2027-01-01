import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { showToast } from '@/components/Toast';
import { useUsableApps } from '@/hooks/use-apps';
import { useHrRights } from '@/hooks/use-hr-access';
import { useNotificationPreferences, useSaveNotificationPreferences } from '@/hooks/use-notifications';
import { registerPushToken } from '@/lib/notifications';
import { worksOnlyForHr } from '@/lib/hr/who';
import { PREFERENCE_GROUPS, type PreferenceKey } from '@/lib/notification-rules';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing } from '@/theme';

/**
 * Settings › Notifications (mobile roadmap P13): the person's settings on the server. They decide
 * which pushes are sent; each switch saves at once. Approvals always notify (someone is waiting).
 */
export default function NotificationPreferencesScreen() {
  const blocked = useBlockedByPhone();
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  // Both are told what waits in HR; only the Owner is told of a changed bank account.
  const { isOwnerOrHr } = useHrRights();
  const toldOfHr = useUsableApps().includes('hr') && isOwnerOrHr;
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const prefs = useNotificationPreferences();
  const save = useSaveNotificationPreferences();

  function toggle(key: PreferenceKey, value: boolean) {
    save.mutate({ [key]: value }, { onError: (err) => showToast(getApiErrorMessage(err, 'Not saved. Try again.'), 'error') });
  }
  const value = (key: PreferenceKey) => (save.isPending && save.variables && key in save.variables ? !!save.variables[key] : !!prefs.data?.[key]);

  if (prefs.isPending) {
    return <Screen><View style={styles.loading}><ActivityIndicator color={colors.primary} /></View></Screen>;
  }
  if (prefs.isError) {
    return <Screen><EmptyState icon="cloud-offline-outline" message={getApiErrorMessage(prefs.error, 'Could not load your settings.')} /></Screen>;
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        {blocked ? (
          <Card style={styles.card}>
            <Muted>Notifications are turned off for this app in your phone’s settings.</Muted>
            <Button label="Open phone settings" variant="secondary" size="sm" onPress={() => void Linking.openSettings()} />
          </Card>
        ) : null}
        <Card>
          <Row label="Push notifications on this account" hint="Alerts on your phone’s lock screen. They never show amounts or names." value={value('pushEnabled')} onChange={(v) => toggle('pushEnabled', v)} />
        </Card>
        <Muted>Which pushes you get. The list of notifications in the app still shows everything. Approvals waiting for you always notify.</Muted>
        {toldOfHr ? <Muted>{`Pushes about HR wait from 9 pm to 7 am.${isOwner ? ' Only a changed bank account is told at once.' : ''}`}</Muted> : null}
        {PREFERENCE_GROUPS.filter((group) => !(hrAlone && group.stock)).map((group) => (
          <View key={group.title} style={styles.group}>
            <Subtitle>{group.title}</Subtitle>
            <Card style={styles.card}>
              {group.items.map((item) => (
                <Row key={item.key} label={item.label} value={value(item.key)} onChange={(v) => toggle(item.key, v)} />
              ))}
            </Card>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}

/** Whether the phone itself keeps notifications back; looked at again on coming back to the app. */
function useBlockedByPhone(): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!Device.isDevice) return;
    let was = false;
    const look = () =>
      void Notifications.getPermissionsAsync()
        .then((permission) => {
          const now = permission.status !== 'granted';
          // Allowed just now, in the phone's settings: this phone is registered for pushes.
          if (was && !now) void registerPushToken();
          was = now;
          setBlocked(now);
        })
        .catch(() => undefined);
    look();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') look();
    });
    return () => subscription.remove();
  }, []);
  return blocked;
}

function Row({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.label}>{label}</Text>
        {hint ? <Muted style={styles.hint}>{hint}</Muted> : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  group: { gap: spacing.sm },
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 44 },
  rowText: { flex: 1 },
  label: { color: colors.text, fontSize: 15 },
  hint: { fontSize: 12 },
});
