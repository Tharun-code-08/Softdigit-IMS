import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Badge, Card, IconCircle, ListRow, Muted, Screen, Subtitle, colors } from '@/components/ui';
import { usePageEnd } from '@/hooks/use-page-end';
import { promptUnlock, saveLockSettings, unlockMethods } from '@/lib/auth/app-lock';
import { LOCK_AFTER_CHOICES, PREVIEW_NOTE, lockActive, unlockMessage, type LockAfterMinutes } from '@/lib/auth/app-lock-rules';
import { useLockStore } from '@/store/lockStore';
import { spacing, typography } from '@/theme';

/** Settings › App lock: on/off and how long the app may stay in the background. */
export default function AppLockScreen() {
  const end = usePageEnd();
  const settings = useLockStore((s) => s.settings);
  const canLock = useLockStore((s) => s.canLock);
  const [methods, setMethods] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void unlockMethods().then(setMethods);
  }, [canLock]);

  const active = lockActive(settings, canLock);

  const toggle = async (next: boolean) => {
    setMessage(null);
    if (!next) {
      // Turning the lock off needs the same proof as unlocking.
      const result = await promptUnlock('Confirm it is you to turn off the app lock');
      if (!result.success) {
        setMessage(unlockMessage(result));
        return;
      }
    }
    await saveLockSettings({ ...settings, enabled: next });
  };

  const choose = async (minutes: LockAfterMinutes) => {
    if (minutes === settings.lockAfterMinutes) return;
    setMessage(null);
    const result = await promptUnlock('Confirm it is you to change when the app locks');
    if (!result.success) {
      setMessage(unlockMessage(result));
      return;
    }
    await saveLockSettings({ ...useLockStore.getState().settings, lockAfterMinutes: minutes });
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: end }]}>
        <Card style={styles.row}>
          <IconCircle name="lock-closed-outline" tone={active ? 'success' : 'default'} size={40} />
          <View style={styles.text}>
            <Text style={styles.title}>App lock</Text>
            <Muted>{canLock ? methods : 'This phone has no screen lock, so the app cannot lock itself.'}</Muted>
          </View>
          <Switch
            // Shown off while the phone has no screen lock: the lock cannot work, whatever was chosen.
            value={active}
            onValueChange={(v) => void toggle(v)}
            disabled={!canLock}
            accessibilityLabel="App lock"
            trackColor={{ true: colors.primary, false: colors.fieldBorder }}
          />
        </Card>
        {message ? <Text style={styles.message} accessibilityRole="alert" accessibilityLiveRegion="polite">{message}</Text> : null}

        {active ? (
          <>
            <Subtitle>Lock after</Subtitle>
            <View style={styles.group}>
              {LOCK_AFTER_CHOICES.map((minutes) => (
                <ListRow
                  key={minutes}
                  title={`${minutes} minute${minutes === 1 ? '' : 's'} away`}
                  right={settings.lockAfterMinutes === minutes ? <Badge label="Chosen" tone="primary" /> : undefined}
                  onPress={() => void choose(minutes)}
                />
              ))}
            </View>
            <Muted>The app always locks when it is opened again after being closed.</Muted>
            <Muted>{PREVIEW_NOTE}</Muted>
          </>
        ) : (
          <Muted>
            {canLock
              ? 'With the lock off, you are signed out when you have not used the app for a while, as on the website.'
              : 'Set a PIN, pattern or fingerprint in your phone settings to use the app lock. Until then you are signed out when you have not used the app for a while.'}
          </Muted>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, gap: spacing.xs },
  title: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  group: { gap: 0 },
  message: { color: colors.danger, fontSize: typography.size.base },
});
