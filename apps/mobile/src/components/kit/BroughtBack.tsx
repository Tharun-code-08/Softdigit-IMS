import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { broughtBackText } from '@/lib/kit/kept-form';
import { colors, radius, spacing, typography } from '@/theme';

/** On top of a form that was opened with what somebody had typed in it before. `discard` asks first. */
export function BroughtBack({ savedAt, discard }: { savedAt: number; discard: () => void }) {
  return (
    <View style={styles.line} accessibilityLiveRegion="polite">
      <Ionicons name="document-text-outline" size={18} color={colors.info} />
      <View style={styles.words}>
        <Text style={styles.text}>{broughtBackText(savedAt)}</Text>
        <Pressable onPress={discard} hitSlop={4} style={({ pressed }) => [styles.discard, pressed && styles.pressed]} accessibilityRole="button">
          <Text style={styles.discardText}>Discard draft</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: spacing.sm, padding: spacing.md, marginBottom: spacing.md, borderRadius: radius.md, backgroundColor: colors.infoLight },
  words: { flex: 1 },
  text: { fontSize: typography.size.sm, lineHeight: 18, color: colors.text },
  discard: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', borderRadius: radius.sm },
  pressed: { opacity: 0.6 },
  discardText: { fontSize: typography.size.sm, fontWeight: '600', color: colors.primaryText },
});
