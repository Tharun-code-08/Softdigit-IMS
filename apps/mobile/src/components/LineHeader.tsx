import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '@/theme';

/** Top of a document line card: product, an optional detail line and a remove (trash) button. */
export function LineHeader({
  title,
  detail,
  onRemove,
}: {
  title: string;
  detail?: string | null;
  onRemove: () => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      <Pressable
        onPress={onRemove}
        hitSlop={8}
        style={({ pressed }) => [styles.remove, pressed && styles.removePressed]}
        accessibilityRole="button"
        accessibilityLabel={`Remove ${title}`}
      >
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginBottom: spacing.sm },
  text: { flex: 1 },
  title: { fontSize: 15, fontWeight: '600', color: colors.text },
  detail: { fontSize: 13, color: colors.muted, marginTop: 2 },
  remove: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginTop: -8, marginRight: -8 },
  removePressed: { backgroundColor: colors.dangerLight },
});
