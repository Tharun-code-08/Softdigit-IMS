import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { colors } from '@/theme';

/** For the moment in which it is not known yet which page is next. */
export function OpeningScreen() {
  return (
    <View style={styles.page} accessibilityRole="progressbar" accessibilityLabel="Opening">
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
});
