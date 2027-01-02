import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { useWaitingWork } from '@/hooks/use-waiting-work';
import { switchWorkspace } from '@/lib/session';
import { getApiErrorMessage } from '@/lib/api-error';
import { getPhoneWorkspace, setPhoneWorkspace, useWorkspaceChoice } from '@/lib/auth/workspace-choice';
import { roleLabel, workspaceAfterSignIn } from '@/lib/auth/workspace-rules';
import { useAuthStore } from '@/store/authStore';
import { radius, spacing, typography } from '@/theme';

/**
 * After a fresh sign-in (mobile roadmap P7): open the workspace this phone used last, or, the
 * first time on this phone with more than one workspace, ask which one. Switching later is in
 * Settings › Workspaces.
 */
export default function ChooseWorkspaceScreen() {
  const user = useAuthStore((s) => s.user);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workspaces = user?.workspaces ?? [];
  // Kept at the last sign-out: it is sent once its workspace is open.
  const waiting = useWaitingWork()?.byCompany ?? {};

  const done = () => {
    useWorkspaceChoice.getState().setPending(false);
    router.replace('/' as Href);
  };

  useEffect(() => {
    if (!user) {
      done();
      return;
    }
    let active = true;
    void (async () => {
      const next = workspaceAfterSignIn(user.workspaces, await getPhoneWorkspace(user.id));
      if (!active) return;
      if (next.action === 'pick') {
        setAsking(true);
        return;
      }
      if (next.action === 'switch') {
        // Offline, or the server refused: stay where the server opened.
        await switchWorkspace(next.companyId).catch(() => undefined);
      } else {
        await setPhoneWorkspace(user.id, next.remember);
      }
      if (active) done();
    })();
    return () => {
      active = false;
    };
    // Runs once per fresh sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(companyId: string, isActive: boolean) {
    if (!user || busy) return;
    setError(null);
    setBusy(companyId);
    try {
      if (isActive) await setPhoneWorkspace(user.id, companyId);
      else await switchWorkspace(companyId);
      done();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not open that workspace. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  if (!asking) {
    return (
      <Screen isBare style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </Screen>
    );
  }

  return (
    <Screen isBare>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.brand}>
          <AppLogo height={48} />
        </View>
        <Title style={styles.title}>Which workspace?</Title>
        <Muted style={styles.gap}>You belong to more than one. This phone will open the one you choose next time too. You can switch in Settings.</Muted>
        {workspaces.map((w) => (
          <Pressable
            key={w.companyId}
            onPress={() => void choose(w.companyId, w.active)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={`${w.companyName}, ${roleLabel(w.role)}${w.active ? ', used last' : ''}${waiting[w.companyId] ? `, ${waiting[w.companyId]} not sent yet` : ''}`}
            disabled={Boolean(busy)}
          >
            <View style={styles.rowText}>
              <Text style={styles.name}>{w.companyName}</Text>
              <Text style={styles.role}>{[roleLabel(w.role), w.active ? 'used last' : null, waiting[w.companyId] ? `${waiting[w.companyId]} not sent yet` : null].filter(Boolean).join(' · ')}</Text>
            </View>
            {busy === w.companyId ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="chevron-forward" size={20} color={colors.muted} />}
          </Pressable>
        ))}
        {error ? (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  body: { paddingVertical: spacing.xl },
  brand: { alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm, minHeight: 64 },
  pressed: { opacity: 0.7 },
  rowText: { flex: 1 },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  role: { fontSize: typography.size.base, color: colors.muted, marginTop: 2 },
  error: { color: colors.danger, fontSize: typography.size.base, marginTop: spacing.sm, textAlign: 'center' },
});
