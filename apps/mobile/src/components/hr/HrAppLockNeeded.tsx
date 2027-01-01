import { useState } from 'react';
import { Linking } from 'react-native';
import { HrNotice } from '@/components/hr/HrNotice';
import { Button } from '@/components/ui';
import { promptUnlock, saveLockSettings } from '@/lib/auth/app-lock';
import { unlockMessage } from '@/lib/auth/app-lock-rules';
import { useLockStore } from '@/store/lockStore';

const TEXT = {
  title: 'Turn on the app lock first',
  why: 'HR shows pay, bank and ID details of your staff, so it opens only while this app locks itself.',
  turnOn: 'Turn on app lock',
  prompt: 'Confirm it is you to turn on the app lock',
  noLockTitle: 'Set a screen lock first',
  noLockSteps: ['Open your phone’s settings and set a PIN, pattern or fingerprint.', 'Come back to this app.'],
  phoneSettings: 'Open phone settings',
};

/** The security page of the phone's settings, or the app's own page there where the phone does not open it. */
const openPhoneSettings = () => Linking.sendIntent('android.settings.SECURITY_SETTINGS').catch(() => Linking.openSettings()).catch(() => undefined);

/** In place of HR while the app lock is off. It goes away by itself once the lock is on. */
export function HrAppLockNeeded() {
  const canLock = useLockStore((s) => s.canLock);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function turnOn() {
    setBusy(true);
    setMessage(null);
    // The same proof as unlocking: it also shows that this person can open the lock again.
    const result = await promptUnlock(TEXT.prompt);
    if (result.success) await saveLockSettings({ ...useLockStore.getState().settings, enabled: true });
    else setMessage(unlockMessage(result));
    setBusy(false);
  }

  if (!canLock) {
    return (
      <HrNotice icon="lock-open-outline" title={TEXT.noLockTitle} text={TEXT.why} steps={TEXT.noLockSteps}>
        <Button label={TEXT.phoneSettings} onPress={() => void openPhoneSettings()} />
      </HrNotice>
    );
  }
  return (
    <HrNotice icon="lock-open-outline" title={TEXT.title} text={TEXT.why} error={message}>
      <Button label={TEXT.turnOn} icon="lock-closed-outline" loading={busy} onPress={() => void turnOn()} />
    </HrNotice>
  );
}
