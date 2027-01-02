import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { HrNoScreenshots, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { secondsLeft } from '@/lib/hr/code-form';
import { codeTimeText } from '@/lib/hr/login-text';
import type { OneTimeCode } from '@/lib/hr/login-types';
import { colors, radius, spacing, typography } from '@/theme';

/** `until`: when it ends, counted from its arrival, as the clock of this phone may be wrong. An instant, so that time away from the app counts. */
export type ShownCode = { code: OneTimeCode; until: number };

/**
 * The code with which somebody signs in to the phone app, shown once. Only its button closes the window, so that a stray tap
 * does not lose the code. The page keeps it: the window is put away while the app is locked.
 */
export function HrOneTimeCodeSheet({ shown: { code: { code, phone, qrCodeDataUrl }, until }, name, onClose }: { shown: ShownCode; name: string; onClose: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = secondsLeft(until, now);
  return (
    // `busy`: the back button of the phone does not close it.
    <HrSheet title={`One-time code for ${name}`} subtitle={`For the number ${phone}`} busy onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
      <HrNoScreenshots />
      <HrSheetText>{`In the app, the person enters ${phone}, chooses the code from HR and ${qrCodeDataUrl ? 'scans or types' : 'types'} this code. Give it only to ${name}: whoever has it can sign in as them.`}</HrSheetText>
      {left > 0 ? (
        <View style={styles.code}>
          {qrCodeDataUrl ? <Image source={{ uri: qrCodeDataUrl }} style={styles.picture} accessibilityLabel="QR code to scan with the phone app" /> : null}
          <Text style={styles.digits} adjustsFontSizeToFit numberOfLines={1} accessibilityLabel={`The code is ${code.split('').join(' ')}`}>{code}</Text>
          <HrText tone="muted">{`Works once, for ${codeTimeText(left)} more minutes, with five tries.`}</HrText>
        </View>
      ) : <HrSheetText tone="problem">This code has ended. Close this window and show a new one.</HrSheetText>}
    </HrSheet>
  );
}

const styles = StyleSheet.create({
  code: { alignItems: 'center', gap: spacing.sm },
  // White, whatever is around it: a camera needs the contrast.
  picture: { width: 200, height: 200, borderRadius: radius.md, backgroundColor: '#FFFFFF' },
  digits: { fontSize: typography.size['3xl'], fontWeight: '700', letterSpacing: 8, fontVariant: ['tabular-nums'], color: colors.text },
});
