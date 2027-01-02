import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getWebOrigin } from '@/api/client';
import { colors, spacing, typography } from '@/theme';

const openTerms = () => void Linking.openURL(`${getWebOrigin()}/terms`);
const openPrivacy = () => void Linking.openURL(`${getWebOrigin()}/privacy`);
/** For a screen reader the whole line is one box to tick, and the two pages stand in its menu. */
const PAGES = [{ name: 'terms', label: 'Read the terms of service' }, { name: 'privacy', label: 'Read the privacy policy' }];

/** "I agree to the terms", with the way to both pages. */
export function TermsCheck({ isOn, onChange, testID }: { isOn: boolean; onChange: (isOn: boolean) => void; testID: string }) {
  return (
    <Pressable
      style={styles.check}
      onPress={() => onChange(!isOn)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: isOn }}
      accessibilityActions={PAGES}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'terms') openTerms();
        if (actionName === 'privacy') openPrivacy();
      }}
      testID={testID}
    >
      <Ionicons name={isOn ? 'checkbox' : 'square-outline'} size={24} color={isOn ? colors.primary : colors.fieldBorder} />
      <Text style={styles.text}>
        I agree to the{' '}
        <Text style={styles.link} onPress={openTerms}>Terms of Service</Text> and the{' '}
        <Text style={styles.link} onPress={openPrivacy}>Privacy Policy</Text>.
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 48 },
  text: { flex: 1, color: colors.text, fontSize: typography.size.base, lineHeight: 20 },
  link: { color: colors.primaryText, fontWeight: '600' },
});
