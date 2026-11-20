import { humanizeCode } from '@/lib/format';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { disableBiometric, isBiometricEnabled } from '@/lib/biometric';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { useAuthStore } from '@/store/authStore';
import { logoutSession, switchWorkspace } from '@/lib/session';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { Badge, Button, Card, IconCircle, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import { colors, radius, spacing, typography } from '@/theme';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function SettingsScreen() {
  const user = useAuthStore((s) => s.user);
  const [biometricOn, setBiometricOn] = useState(false);

  useEffect(() => {
    void isBiometricEnabled().then(setBiometricOn);
  }, []);

  async function handleDisableBiometric() {
    await disableBiometric();
    setBiometricOn(false);
  }

  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const workspaces = user?.workspaces ?? [];

  function handleSwitch(companyId: string, companyName: string) {
    confirmAlert('Switch workspace', `Open ${companyName}? You will see its products, stock and documents.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Switch',
        onPress: async () => {
          setSwitchingTo(companyId);
          try {
            await switchWorkspace(companyId);
            router.replace('/' as Href);
          } catch (err) {
            confirmAlert('Could not switch', getApiErrorMessage(err, 'Try again.'), [{ text: 'OK' }]);
          } finally {
            setSwitchingTo(null);
          }
        },
      },
    ]);
  }

  async function handleSignOut() {
    confirmAlert('Sign out', 'Leave this session?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await logoutSession();
          router.replace('/(auth)/login');
        },
      },
    ]);
  }

  return (
    <Screen>
      <ScrollView>

        {/* Who is signed in. */}
        <Card style={styles.profile}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(user?.name ?? '?').trim().charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.profileText}>
            <Text style={styles.profileName}>{user?.name ?? '—'}</Text>
            <Muted>{user?.email ?? '—'}</Muted>
            <View style={styles.profileBadges}>
              {user?.role ? <Badge label={humanizeCode(user.role)} tone="primary" /> : null}
              {user?.shop ? <Badge label={user.shop.shopName} tone="default" /> : null}
            </View>
          </View>
        </Card>

        {workspaces.length > 1 ? (
          <>
            <Subtitle>Workspaces</Subtitle>
            <View style={styles.group}>
              {workspaces.map((w) => (
                <ListRow
                  key={w.companyId}
                  left={<IconCircle name="business-outline" tone={w.active ? 'primary' : 'default'} size={36} />}
                  title={w.companyName}
                  subtitle={humanizeCode(w.role)}
                  right={w.active ? <Badge label="Current" tone="primary" /> : switchingTo === w.companyId ? <Badge label="Switching…" tone="default" /> : undefined}
                  onPress={w.active || switchingTo ? undefined : () => handleSwitch(w.companyId, w.companyName)}
                />
              ))}
            </View>
          </>
        ) : null}

        <Subtitle>Preferences</Subtitle>
        <View style={styles.group}>
          <ListRow
            left={<IconCircle name="notifications-outline" tone="default" size={36} />}
            title="Notifications"
            subtitle="What to be told about, and how often"
            onPress={() => router.push('/settings/notifications' as Href)}
          />
          <ListRow
            left={<IconCircle name="phone-portrait-outline" tone="default" size={36} />}
            title="Active devices"
            subtitle="Phones signed in to your account"
            onPress={() => router.push('/settings/devices' as Href)}
          />
          <ListRow
            left={<IconCircle name="finger-print-outline" tone={biometricOn ? 'success' : 'default'} size={36} />}
            title="Biometric sign-in"
            subtitle={biometricOn ? 'On. Tap to turn off.' : 'Off. You can turn it on the next time you sign in.'}
            right={<Badge label={biometricOn ? 'On' : 'Off'} tone={biometricOn ? 'success' : 'default'} />}
            onPress={biometricOn ? handleDisableBiometric : undefined}
          />
          {hasPermission(user, 'product:read') ? (
            <ListRow
              left={<IconCircle name="barcode-outline" tone="default" size={36} />}
              title="Barcode mappings"
              subtitle="Barcodes linked to products"
              onPress={() => router.push('/(app)/barcode-management' as Href)}
            />
          ) : null}
        </View>

        {user?.shop ? (
          <>
            <Subtitle>Shop</Subtitle>
            <Card>
              <DetailField label="Name" value={user.shop.shopName} />
              <DetailField label="Number" value={user.shop.shopNumber} />
              <DetailField label="Contact" value={user.shop.contactPerson} />
            </Card>
          </>
        ) : null}

        <Subtitle>About</Subtitle>
        <Card>
          <DetailField label="Version" value={Constants.expoConfig?.version ?? '0.0.1'} />
          <DetailField label="API" value={Constants.expoConfig?.extra?.apiUrl ?? '—'} />
        </Card>

        <View style={styles.signOutWrap}>
          <Button label="Sign out" variant="danger" onPress={handleSignOut} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  signOutWrap: { marginTop: spacing.xl },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.base },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.onPrimary, fontSize: typography.size['2xl'], fontWeight: '700' },
  profileText: { flex: 1 },
  profileName: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  profileBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  group: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
});
