import { useEffect, useState } from 'react';
import { AppState, Linking, ScrollView, StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { YesNoField } from '@/components/kit/Fields';
import { NotUpToDate, Section } from '@/components/kit/Parts';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { useUsableApps } from '@/hooks/use-apps';
import { useHrRights } from '@/hooks/use-hr-access';
import { useNotificationPreferences, useSaveNotificationPreferences } from '@/hooks/use-notifications';
import { registerPushToken } from '@/lib/notifications';
import { worksOnlyForHr } from '@/lib/hr/who';
import { PREFERENCE_GROUPS, type PreferenceKey } from '@/lib/notification-rules';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { spacing } from '@/theme';

/**
 * Settings › Notifications: the person's settings on the server. They decide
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

  if (!prefs.data) {
    return <Screen>{prefs.isError ? <ErrorState message={getApiErrorMessage(prefs.error, 'Could not load your settings.')} onRetry={() => void prefs.refetch()} /> : <DetailSkeleton />}</Screen>;
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <NotUpToDate query={prefs} />
        {blocked ? (
          <Section warning>
            <Muted>Notifications are turned off for this app in your phone’s settings.</Muted>
            <Button label="Open phone settings" variant="secondary" size="sm" onPress={() => void Linking.openSettings()} />
          </Section>
        ) : null}
        <Section>
          <YesNoField label="Push notifications on this account" hint="Alerts on your phone’s lock screen. They never show amounts or names." value={value('pushEnabled')} onChange={(v) => toggle('pushEnabled', v)} />
        </Section>
        <Muted>Which pushes you get. The list of notifications in the app still shows everything. Approvals waiting for you always notify.</Muted>
        {toldOfHr ? <Muted>{`Pushes about HR wait from 9 pm to 7 am.${isOwner ? ' Only a changed bank account is told at once.' : ''}`}</Muted> : null}
        {PREFERENCE_GROUPS.filter((group) => !(hrAlone && group.stock)).map((group) => (
          <Section key={group.title} title={group.title}>
            {group.items.map((item) => (
              <YesNoField key={item.key} label={item.label} value={value(item.key)} onChange={(v) => toggle(item.key, v)} />
            ))}
          </Section>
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

const styles = StyleSheet.create({ body: { gap: spacing.md, paddingBottom: spacing.xl } });
