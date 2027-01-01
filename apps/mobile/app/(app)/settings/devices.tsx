import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { HeadedList } from '@/components/kit/HeadedList';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { getActiveDevices, logoutAllDevices, revokeDevice, type RegisteredDevice } from '@/lib/device-info';
import { humanizeCode } from '@/lib/format';
import { stampText } from '@/lib/kit/clock';
import { useAuthStore } from '@/store/authStore';

const idOf = ({ id }: RegisteredDevice) => id;
const aboutOf = ({ platform, osVersion }: RegisteredDevice) => [humanizeCode(platform), osVersion].filter(Boolean).join(' ');
/** An older server can leave out when a phone was last used. */
const usedText = ({ lastLoginAt }: RegisteredDevice) => (Number.isNaN(Date.parse(lastLoginAt)) ? null : `Last used ${stampText(lastLoginAt)}`);

/** Settings › Security › Notification devices: the phones that get notifications for this account. */
export default function NotificationDevicesScreen() {
  const userId = useAuthStore((s) => s.user?.id);
  const devicesKey = ['notification-devices', userId];
  const query = useQuery({ queryKey: devicesKey, queryFn: getActiveDevices, staleTime: 0 });
  const list = useWholeList(query, query.data ?? [], idOf);
  /** The phone, or 'all', that something is done with. */
  const [busy, setBusy] = useState<string | null>(null);

  async function run(what: string, action: () => Promise<void>, done: string, failed: string) {
    setBusy(what);
    try {
      await action();
      showToast(done);
    } catch (error) {
      showToast(getApiErrorMessage(error, failed), 'error', 4000);
    } finally {
      // Also after a failure: a part of the phones can be signed out already.
      await query.refetch();
      setBusy(null);
    }
  }

  async function stop({ id, deviceId, deviceName }: RegisteredDevice) {
    const isSure = await confirmAction({
      title: `Stop notifications on ${deviceName}?`,
      message: 'It stays signed in. To sign it out, use Settings › Security.',
      confirmLabel: 'Stop notifications',
      tone: 'danger',
      icon: 'notifications-off-outline',
    });
    if (isSure) await run(id, () => revokeDevice(deviceId), 'Notifications stopped for that phone', 'Could not stop notifications for that phone. Try again.');
  }

  async function signOutOthers() {
    const isSure = await confirmAction({
      title: 'Sign out everywhere else?',
      message: 'Every other phone, browser and computer is signed out. This phone stays signed in.',
      confirmLabel: 'Sign out',
      tone: 'danger',
      icon: 'log-out-outline',
    });
    if (isSure) await run('all', logoutAllDevices, 'Signed out everywhere else', 'Could not sign out the other devices. Try again.');
  }

  return (
    <Screen style={styles.screen}>
      <HeadedList
        list={list}
        about="the phones"
        readAgain={devicesKey}
        empty={{ icon: 'phone-portrait-outline', message: 'No phones are registered yet. A phone appears here after it has been signed in to the app.' }}
        head={<Muted>Phones that get notifications for your account. To sign a phone out, use Settings › Security.</Muted>}
        foot={list.rows.length > 1 ? <Button label="Sign out everywhere else" variant="secondary" onPress={() => void signOutOthers()} loading={busy === 'all'} disabled={busy !== null} /> : null}
        renderItem={(device) => {
          const used = usedText(device);
          return (
            <Section>
              <Words tone="strong">{device.deviceName}</Words>
              <Words tone="muted">{[aboutOf(device), used].filter(Boolean).join(' · ')}</Words>
              {device.isCurrent ? (
                <>
                  <Statuses statuses={[{ label: 'This phone', tone: 'primary' }]} />
                  <Muted>To get fewer notifications here, use Settings › Notifications.</Muted>
                </>
              ) : (
                <Buttons>
                  <Button label="Stop notifications" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Stop notifications on ${device.deviceName}`} onPress={() => void stop(device)} loading={busy === device.id} disabled={busy !== null} />
                </Buttons>
              )}
            </Section>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
