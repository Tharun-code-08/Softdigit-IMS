import { type ReactNode, useEffect, useState } from 'react';
import { AppState, Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { AppLogo } from '@/components/AppLogo';
import { Button, Muted, Screen, Title } from '@/components/ui';
import { applicationId, appVersion, nativeVersion } from '@/lib/app-info';
import { checkMinimumVersion } from '@/lib/min-version';
import { logoutSession } from '@/lib/session';
import { updateRequired, useAppGateStore } from '@/store/appGateStore';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';
import { spacing } from '@/theme';

/**
 * Covers the whole app with "Update the app" while this build is older than the server serves:
 * checked at start and on every return to the app, and at once when a request is refused for it.
 * What is underneath stays, so nothing typed or saved on the phone is lost.
 */
export function UpdateGate({ children }: { children: ReactNode }) {
  const required = useAppGateStore((s) => updateRequired(s, nativeVersion()));

  useEffect(() => {
    void checkMinimumVersion();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkMinimumVersion();
    });
    return () => subscription.remove();
  }, []);

  return (
    <>
      {children}
      {/* A modal lies over sheets and the lock screen too, and takes the back button. */}
      <Modal visible={required} animationType="none" onRequestClose={() => undefined}>
        <UpdateScreen />
      </Modal>
    </>
  );
}

function openStore() {
  const id = applicationId();
  void Linking.openURL(`market://details?id=${id}`)
    .catch(() => Linking.openURL(`https://play.google.com/store/apps/details?id=${id}`))
    .catch(() => undefined);
}

function UpdateScreen() {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const [busy, setBusy] = useState(false);
  const android = Platform.OS === 'android';

  const signOut = async () => {
    setBusy(true);
    try {
      await logoutSession();
      useLockStore.getState().unlock();
      router.replace('/(auth)/sign-in' as Href);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen isBare style={styles.screen}>
      <View style={styles.body}>
        <AppLogo height={56} />
        <Title style={styles.center}>Update the app</Title>
        <Muted style={styles.center}>
          {`This version of SoftdigitIMS is too old. Update it ${android ? 'from Google Play ' : 'from the App Store '}to carry on. Anything not yet sent stays saved on this phone. Signing out removes drafts.`}
        </Muted>
        <Muted style={styles.center}>{`Your version: ${appVersion() ?? 'unknown'}`}</Muted>
      </View>
      <View style={styles.actions}>
        {android ? <Button label="Update on Google Play" icon="download-outline" size="lg" onPress={openStore} /> : null}
        {signedIn ? <Button label="Sign out" variant="ghost" onPress={() => void signOut()} loading={busy} /> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { justifyContent: 'center' },
  body: { alignItems: 'center', gap: spacing.md },
  center: { textAlign: 'center' },
  actions: { gap: spacing.sm, marginTop: spacing.xl },
});
