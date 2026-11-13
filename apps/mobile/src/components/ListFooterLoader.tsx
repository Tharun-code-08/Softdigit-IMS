import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { colors, spacing } from '@/theme';

/** Spinner under a list while the next page loads; keeps its height so the list does not jump. */
export function ListFooterLoader({ loading }: { loading: boolean }) {
  return (
    <View style={styles.footer} accessibilityLabel={loading ? 'Loading more' : undefined}>
      {loading ? <ActivityIndicator color={colors.primary} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { height: 56, alignItems: 'center', justifyContent: 'center', paddingBottom: spacing.sm },
});
