import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DrawerActions, useNavigation } from '@react-navigation/native';
import { router } from 'expo-router';
import { colors } from '@/theme';

/**
 * Header back arrow for screens at the top of a section (lists opened from the
 * drawer or a Home shortcut). Goes back when there is somewhere to go, and to
 * Home otherwise, so a screen opened from a link is never a dead end.
 */
export function HeaderBackButton() {
  return (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={[styles.button, styles.left]}
      accessibilityRole="button"
      accessibilityLabel="Go back"
    >
      <Ionicons name="arrow-back" size={24} color={colors.text} />
    </Pressable>
  );
}

/** Opens the navigation drawer from any screen inside it. */
export function HeaderMenuButton({ left = false }: { left?: boolean }) {
  const navigation = useNavigation();
  return (
    <Pressable
      onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
      style={[styles.button, left && styles.left]}
      accessibilityRole="button"
      accessibilityLabel="Open navigation menu"
    >
      <Ionicons name="menu-outline" size={24} color={colors.text} />
    </Pressable>
  );
}

/** Stack screen options for the first screen of a drawer section. */
export const sectionRootOptions = {
  headerLeft: () => <HeaderBackButton />,
  headerRight: () => <HeaderMenuButton />,
};

/** Stack screen options for the first screen of a bottom tab (no back: it is a tab). */
export const tabRootOptions = {
  headerLeft: () => <HeaderMenuButton left />,
};

const styles = StyleSheet.create({
  // 48dp touch target.
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  // Same gap before the title as the native back arrow.
  left: { marginLeft: -4, marginRight: 16 },
});
