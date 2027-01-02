import { forwardRef } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';

/** The six boxes share the width of the page, so that a digit has no more room than this. */
const MOST_GROWTH = 1.6;

type Props = {
  value: string;
  onChangeText: (value: string) => void;
  onComplete?: (value: string) => void;
  accessibilityLabel: string;
  autoFocus?: boolean;
  testID?: string;
  /** "sms-otp" lets Android offer the code from the text message. */
  autoComplete?: 'sms-otp' | 'one-time-code' | 'off';
};

/**
 * Six boxes for a one-time code. A single invisible text field sits on top, so typing,
 * pasting, deleting and the keyboard's suggested code all behave like one normal field.
 */
export const CodeInput = forwardRef<TextInputInstance, Props>(function CodeInput(
  { value, onChangeText, onComplete, accessibilityLabel, autoFocus, testID, autoComplete = 'one-time-code' },
  ref,
) {
  const digits = value.replace(/\D/g, '').slice(0, 6);
  return (
    <View style={styles.wrap}>
      <View style={styles.row} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {Array.from({ length: 6 }, (_, i) => (
          <View key={i} style={[styles.box, i === digits.length && styles.boxActive]}>
            <Text style={styles.digit} maxFontSizeMultiplier={MOST_GROWTH}>{digits[i] ?? ''}</Text>
          </View>
        ))}
      </View>
      <TextInput
        ref={ref}
        testID={testID}
        style={styles.input}
        value={digits}
        onChangeText={(text) => {
          const next = text.replace(/\D/g, '').slice(0, 6);
          onChangeText(next);
          if (next.length === 6) onComplete?.(next);
        }}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete={autoComplete}
        maxLength={6}
        autoFocus={autoFocus}
        caretHidden
        accessibilityLabel={accessibilityLabel}
        accessibilityHint="Six digits"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { position: 'relative', marginBottom: spacing.md },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  box: {
    flex: 1, aspectRatio: 0.85, maxWidth: 56, borderRadius: radius.md, borderWidth: 1, borderColor: colors.fieldBorder,
    backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center',
  },
  boxActive: { borderColor: colors.primary, borderWidth: 2 },
  digit: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  input: { ...StyleSheet.absoluteFill, opacity: 0.02, color: 'transparent', fontSize: 1 },
});
