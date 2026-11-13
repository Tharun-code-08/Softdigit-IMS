import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, typography } from '@/theme';

/** A phone number or email address that opens the dialler / mail app when tapped. */
export function ContactRow({ kind, value }: { kind: 'phone' | 'email'; value: string }) {
  const url = kind === 'phone' ? `tel:${value.replace(/[^\d+]/g, '')}` : `mailto:${value}`;
  return (
    <Pressable
      style={styles.row}
      onPress={() => void Linking.openURL(url).catch(() => undefined)}
      accessibilityRole="link"
      accessibilityLabel={kind === 'phone' ? `Call ${value}` : `Email ${value}`}
    >
      <Ionicons name={kind === 'phone' ? 'call-outline' : 'mail-outline'} size={20} color={colors.primary} />
      <View style={styles.text}>
        <Text style={styles.label}>{kind === 'phone' ? 'Phone' : 'Email'}</Text>
        <Text style={styles.value}>{value}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  text: { flex: 1 },
  label: { fontSize: typography.size.sm, color: colors.muted },
  value: { fontSize: typography.size.base, color: colors.primary },
});
