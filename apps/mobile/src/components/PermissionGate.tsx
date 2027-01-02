import type { ReactNode } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui';
import { useAuthStore } from '@/store/authStore';
import { hasAnyPermission } from '@/lib/permissions';
import { colors, spacing, typography } from '@/theme';

/** A page that only some roles may open. Everybody else reads why, and has a way on. */
export function PermissionGate({
  permission,
  children,
}: {
  /** One permission, or several of which any is enough. */
  permission: string | readonly string[];
  children: ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  if (hasAnyPermission(user, ...(typeof permission === 'string' ? [permission] : permission))) return <>{children}</>;

  return (
    <View style={styles.container}>
      <Ionicons name="lock-closed-outline" size={48} color={colors.muted} />
      <Text style={styles.title} accessibilityRole="header">Not for your role</Text>
      <Text style={styles.message}>Ask the owner or an admin of your company.</Text>
      <WayOn />
    </View>
  );
}

/** A link or a notification opens a page with nothing behind it: the way on is Home then. */
function WayOn() {
  const canGoBack = router.canGoBack();
  return (
    <View style={styles.wayOn}>
      <Button label={canGoBack ? 'Go back' : 'Go to Home'} variant="secondary" fullWidth={false} onPress={() => (canGoBack ? router.back() : router.replace('/' as Href))} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['2xl'],
    backgroundColor: colors.bg,
  },
  title: {
    fontSize: typography.size.lg,
    fontWeight: typography.weight.semibold as '600',
    color: colors.text,
    marginTop: spacing.base,
    marginBottom: spacing.sm,
  },
  message: {
    fontSize: typography.size.sm,
    color: colors.muted,
    textAlign: 'center',
  },
  wayOn: { marginTop: spacing.lg },
});
