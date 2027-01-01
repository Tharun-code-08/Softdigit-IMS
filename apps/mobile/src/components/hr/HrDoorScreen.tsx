import { Linking } from 'react-native';
import { router, type Href } from 'expo-router';
import { getWebOrigin } from '@/api/client';
import { HrNotice } from '@/components/hr/HrNotice';
import { requestSignOut } from '@/components/SignOutSheet';
import { Button } from '@/components/ui';
import { DOOR_ACTION_LABELS, doorScreen, type DoorAction } from '@/lib/hr/door-screens';
import { useHrDoor, type HrClosedState } from '@/lib/hr/hr-door';
import { useAuthStore } from '@/store/authStore';

async function signOut() {
  if (await requestSignOut()) router.replace('/(auth)/sign-in' as Href);
}

/** In place of HR while it is closed for this sign-in: what the person has to do first, and the button for it. */
export function HrDoorScreen({ state, checking, onCheckAgain }: { state: HrClosedState; checking: boolean; onCheckAgain: () => void }) {
  const email = useAuthStore((s) => s.user?.email ?? null);
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const twoStep = useHrDoor((s) => s.access?.twoStep ?? null);
  const screen = doorScreen(state, { isOwner, hasEmail: !!email, twoStep });

  const run: Record<DoorAction, () => void> = {
    'sign-out': () => void signOut(),
    'set-up-two-step': () => router.push('/security-setup' as Href),
    'turn-off-two-step': () => router.push({ pathname: '/security-setup', params: { mode: 'off' } } as never),
    // Only for the address of this login, which the server has: see EMAIL_REQUIRED.
    'new-password': () => router.push({ pathname: '/(auth)/forgot-password', params: { email: email ?? '' } } as never),
    'check-again': onCheckAgain,
    'open-website': () => void Linking.openURL(`${getWebOrigin()}/hr`).catch(() => undefined),
  };

  return (
    <HrNotice icon={state === 'WEBSITE_ONLY' ? 'globe-outline' : 'lock-closed-outline'} title={screen.title} text={screen.text} steps={screen.steps}>
      {screen.actions.map((action, index) => (
        <Button key={action} label={DOOR_ACTION_LABELS[action]} variant={index === 0 ? 'primary' : 'secondary'} loading={action === 'check-again' && checking} onPress={run[action]} />
      ))}
    </HrNotice>
  );
}
