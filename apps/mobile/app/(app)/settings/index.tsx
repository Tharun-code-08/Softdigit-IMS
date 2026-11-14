import { humanizeCode } from '@/lib/format';
import { useEffect, useState } from 'react';
import { ScrollView, View, StyleSheet, Alert } from 'react-native';
import { disableBiometric, isBiometricEnabled } from '@/lib/biometric';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { useAuthStore } from '@/store/authStore';
import { logoutSession } from '@/lib/session';
import { hasPermission } from '@/lib/permissions';
import { Screen, Subtitle, Card, Muted, Button } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import { spacing } from '@/theme';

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

  async function handleSignOut() {
    Alert.alert('Sign out', 'Leave this session?', [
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

        <Subtitle>Profile</Subtitle>
        <Card>
          <DetailField label="Name" value={user?.name ?? '—'} />
          <DetailField label="Email" value={user?.email ?? '—'} />
          <DetailField label="Role" value={user?.role ? humanizeCode(user.role) : '—'} />
        </Card>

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

        <Subtitle>Notifications</Subtitle>
        <Card>
          <Button
            label="Preferences"
            variant="secondary"
            onPress={() => router.push('/settings/notifications' as Href)}
          />
        </Card>

        <Subtitle>Security</Subtitle>
        <Card>
          <Button
            label="Active Devices"
            variant="secondary"
            onPress={() => router.push('/settings/devices' as Href)}
          />
          {biometricOn ? (
            <Button label="Turn off biometric login" variant="secondary" onPress={handleDisableBiometric} />
          ) : (
            <Muted>Biometric login is off. You can turn it on the next time you sign in.</Muted>
          )}
        </Card>

        {hasPermission(user, 'product:read') ? (
          <>
            <Subtitle>Administration</Subtitle>
            <Card>
              <Button
                label="Manage Barcode Mappings"
                variant="secondary"
                onPress={() => router.push('/(app)/barcode-management' as Href)}
              />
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
});
