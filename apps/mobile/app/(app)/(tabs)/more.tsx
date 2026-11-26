import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { Button, IconCircle, ListRow, Screen } from '@/components/ui';
import { confirmAlert } from '@/components/ConfirmSheet';
import { MORE_SECTIONS, useMenuFilter } from '@/lib/navigation-menu';
import { useAuthStore } from '@/store/authStore';
import { logoutSession } from '@/lib/session';
import { humanizeCode } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/** More tab: account, then every other area of the app grouped by purpose. */
export default function MoreScreen() {
  const user = useAuthStore((s) => s.user);
  const visible = useMenuFilter();
  const initial = (user?.name ?? '?').trim().charAt(0).toUpperCase();

  function signOut() {
    confirmAlert('Sign out', 'Leave this session? Anything not yet sent stays saved on this device.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href));
        },
      },
    ]);
  }

  return (
    <Screen style={styles.screen}>
      <AppBar title="More" />
      <ScrollView contentContainerStyle={styles.content}>
        <ListGroup>
          <ListRow
            left={
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
            }
            title={user?.name ?? 'Account'}
            subtitle={[user?.role ? humanizeCode(user.role) : null, user?.shop?.shopName].filter(Boolean).join(' · ')}
            onPress={() => router.push('/settings' as Href)}
          />
        </ListGroup>

        {MORE_SECTIONS.map((section) => {
          const items = section.items.filter(visible);
          if (items.length === 0) return null;
          return (
            <ListGroup key={section.title} title={section.title}>
              {items.map((item) => (
                <ListRow
                  key={item.label}
                  left={<IconCircle name={item.icon} tone="default" size={36} />}
                  title={item.label}
                  onPress={() => router.push(item.route)}
                />
              ))}
            </ListGroup>
          );
        })}

        <Button label="Sign out" variant="secondary" icon="log-out-outline" onPress={signOut} />
        <Text style={styles.version}>{`Version ${Constants.expoConfig?.version ?? '0.0.1'}`}</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.onPrimary, fontSize: typography.size.lg, fontWeight: '700' },
  version: { textAlign: 'center', color: colors.muted, fontSize: typography.size.xs, marginTop: spacing.base },
});
