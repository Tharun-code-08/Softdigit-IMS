import { ActivityIndicator, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { showToast } from '@/components/Toast';
import { useNotificationPreferences, useSaveNotificationPreferences } from '@/hooks/use-notifications';
import { PREFERENCE_GROUPS, type PreferenceKey } from '@/lib/notification-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing } from '@/theme';

/**
 * Settings › Notifications (mobile roadmap P13): the person's settings on the server, the same ones
 * the website shows. Each switch saves at once. Approvals always notify (someone is waiting).
 */
export default function NotificationPreferencesScreen() {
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
        <Card>
          <Row label="Push notifications on this account" hint="Alerts on your phone’s lock screen. They never show amounts or names." value={value('pushEnabled')} onChange={(v) => toggle('pushEnabled', v)} />
        </Card>
        <Muted>Which notifications you get, in the app, on the website and as pushes. Approvals waiting for you always notify.</Muted>
        {PREFERENCE_GROUPS.map((group) => (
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
