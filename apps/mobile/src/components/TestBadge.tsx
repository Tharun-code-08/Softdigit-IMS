import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { currentVariant } from '@/lib/app-info';
import { showsTestLabel } from '@/lib/build-variant';
import { colors, typography } from '@/theme';

/** "TEST" over every screen of a build that is not the store's. It takes no touches. */
export function TestBadge() {
  const insets = useSafeAreaInsets();
  if (!showsTestLabel(currentVariant())) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 2 }]}>
      <Text style={styles.label} maxFontSizeMultiplier={typography.most.chip} accessibilityLabel="Test build">TEST</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  label: {
    color: colors.onPrimary,
    backgroundColor: colors.warning,
    fontSize: typography.size.xs,
    fontWeight: '700',
    letterSpacing: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
});
