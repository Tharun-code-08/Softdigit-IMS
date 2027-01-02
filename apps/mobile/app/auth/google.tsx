import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Muted, Screen, colors } from '@/components/ui';
import { claimGoogleReturn, finishGoogleReturn, goAfterGoogle } from '@/lib/auth/google-sign-in';
import { googleReturnFromParams } from '@/lib/auth/google-rules';

/**
 * Where the browser tab returns after Google (retailims://auth/google?code=…), also when Android
 * had closed the app meanwhile. Finishes the sign-in with the secret this phone kept and moves on;
 * a link with no sign-in in progress on this phone is ignored.
 */
export default function GoogleReturnScreen() {
  const params = useLocalSearchParams<{ code?: string; error?: string; linked?: string }>();
  const code = typeof params.code === 'string' ? params.code : undefined;
  const error = typeof params.error === 'string' ? params.error : undefined;
  const linked = typeof params.linked === 'string' ? params.linked : undefined;

  useEffect(() => {
    claimGoogleReturn();
    let active = true;
    void finishGoogleReturn(googleReturnFromParams({ code, error, linked })).then((result) => {
      if (active) goAfterGoogle(result);
    });
    return () => {
      active = false;
    };
  }, [code, error, linked]);

  return (
    <Screen isBare style={styles.center}>
      <View style={styles.center} accessibilityLiveRegion="polite">
        <ActivityIndicator size="large" color={colors.primary} />
        <Muted style={styles.text}>Finishing Google sign-in…</Muted>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  text: { marginTop: 16 },
});
