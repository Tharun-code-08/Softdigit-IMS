import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { IconButton } from '@/components/ui';
import { useLinkFilter } from '@/hooks/use-apps';
import type { PhoneAppId } from '@/lib/apps/manifest';
import { PRODUCTS, searchPage } from '@/lib/search-kinds';
import { colors, radius, spacing, typography } from '@/theme';

/** On top of both Homes: the way to the search over everything, and to the scanner for who may see products. */
export function HomeSearch({ app }: { app: PhoneAppId }) {
  const canScan = useLinkFilter()(PRODUCTS);
  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => router.push(searchPage({ app }) as Href)}
        style={({ pressed }) => [styles.search, pressed && styles.pressed]}
        accessibilityRole="search"
        accessibilityLabel="Search products, customers, suppliers and documents"
      >
        <Ionicons name="search" size={18} color={colors.muted} />
        <Text style={styles.text}>{app === 'accounting' ? 'Search bills, customers, suppliers…' : 'Search products, customers, orders…'}</Text>
      </Pressable>
      {canScan ? <IconButton icon="barcode-outline" accessibilityLabel="Scan a barcode" onPress={() => router.push(searchPage({ app, scans: true }) as Href)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.base },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.md,
  },
  pressed: { backgroundColor: colors.pressed },
  text: { flex: 1, paddingVertical: spacing.sm, fontSize: typography.size.base, color: colors.muted },
});
