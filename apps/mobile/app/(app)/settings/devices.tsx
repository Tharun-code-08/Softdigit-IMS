import { useState, useEffect } from 'react';
import { ScrollView, View, Alert, RefreshControl, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen, Card, Muted, Button, Badge } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import { ErrorState } from '@/components/ErrorState';
import { colors, spacing } from '@/theme';
import { getActiveDevices, revokeDevice, logoutAllDevices, type RegisteredDevice } from '@/lib/device-info';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function ActiveDevicesScreen() {
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    loadDevices();
  }, []);

  async function loadDevices() {
    try {
      const devs = await getActiveDevices();
      setDevices(devs);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  async function onRefresh() {
    setRefreshing(true);
    await loadDevices();
    setRefreshing(false);
  }

  async function onRevokeDevice(device: RegisteredDevice) {
    if (device.isCurrent) {
      Alert.alert('This phone', 'To stop notifications on this phone, turn them off in Settings › Notifications.');
      return;
    }

    confirmAlert(
      'Stop notifications',
      `${device.deviceName} stops getting notifications for this account. It stays signed in: to sign it out, use Settings › Security.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Stop',
          style: 'destructive',
          onPress: async () => {
            try {
              await revokeDevice(device.deviceId);
              await loadDevices();
              showToast('Notifications stopped for that phone');
            } catch {
              Alert.alert('Not stopped', 'Could not stop notifications for that phone. Try again.');
            }
          },
        },
      ]
    );
  }

  async function onLogoutAll() {
    confirmAlert(
      'Logout from all devices',
      'You will be logged out from all devices except this one. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Logout all',
          style: 'destructive',
          onPress: async () => {
            try {
              await logoutAllDevices();
              await loadDevices();
              showToast('Signed out of all other devices');
            } catch {
              Alert.alert('Not signed out', 'Could not sign out the other devices. Try again.');
            }
          },
        },
      ]
    );
  }

  return (
    <Screen>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        <Muted style={{ marginBottom: spacing.lg }}>
          Phones that get notifications for your account. To sign a phone out, use Settings › Security.
        </Muted>

        {loading ? (
          <Card>
            <Muted>Loading devices…</Muted>
          </Card>
        ) : loadFailed ? (
          <ErrorState message="Could not load active devices." onRetry={loadDevices} />
        ) : devices.length === 0 ? (
          <Card>
            <Muted>
              No devices are registered yet. A phone appears here after it has been signed in
              to the app.
            </Muted>
          </Card>
        ) : (
          <>
            {devices.map((device) => (
              <Card key={device.id} style={device.isCurrent ? styles.currentDevice : undefined}>
                <View style={styles.deviceHeader}>
                  <View style={styles.deviceInfo}>
                    <Ionicons
                      name={
                        device.platform.toLowerCase().includes('ios')
                          ? 'phone-portrait-outline'
                          : 'phone-portrait-outline'
                      }
                      size={24}
                      color={colors.primary}
                    />
                    <View style={styles.deviceText}>
                      <DetailField label="Device" value={device.deviceName} />
                      {device.isCurrent ? (
                        <Badge label="Current device" tone="primary" />
                      ) : (
                        <Muted style={{ fontSize: 12 }}>
                          Last login: {new Date(device.lastLoginAt).toLocaleDateString()}
                        </Muted>
                      )}
                    </View>
                  </View>
                </View>
                <DetailField label="Platform" value={device.platform} />
                <DetailField label="OS Version" value={device.osVersion} />
                {!device.isCurrent && (
                  <Button
                    label="Stop notifications"
                    variant="secondary"
                    onPress={() => onRevokeDevice(device)}
                  />
                )}
              </Card>
            ))}

            {devices.length > 1 && (
              <View style={styles.actions}>
                <Button
                  label="Logout from all other devices"
                  variant="secondary"
                  onPress={onLogoutAll}
                />
              </View>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  currentDevice: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  deviceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  deviceInfo: {
    flexDirection: 'row',
    gap: spacing.md,
    flex: 1,
  },
  deviceText: {
    flex: 1,
  },
  actions: {
    marginTop: spacing.lg,
  },
});
