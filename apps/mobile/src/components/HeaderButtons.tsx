import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { colors } from '@/theme';

/**
 * Header back arrow for the first screen of a section (opened from the
 * Transactions or More tab, a dashboard tile or a link). Goes back when there
 * is somewhere to go, and to Home otherwise, so no screen is a dead end.
 */
export function HeaderBackButton({ icon = 'arrow-back', label = 'Go back' }: { icon?: keyof typeof Ionicons.glyphMap; label?: string } = {}) {
  return (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={styles.button}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={24} color={colors.text} />
    </Pressable>
  );
}

/** Stack screen options for the first screen of a section. */
export const sectionRootOptions = {
  headerLeft: () => <HeaderBackButton />,
};

const styles = StyleSheet.create({
  // 48dp touch target, with the same gap before the title as the native back arrow.
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginLeft: -4, marginRight: 16 },
});
