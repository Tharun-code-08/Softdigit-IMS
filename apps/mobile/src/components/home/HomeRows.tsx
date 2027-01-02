import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, Muted } from '@/components/ui';
import type { HomeRow } from '@/lib/home/blocks';
import { colors, spacing, typography } from '@/theme';

/** Rows of a Home under one title. Nothing while there are none. */
export function HomeRows({ title, rows }: { title?: string; rows: readonly HomeRow[] }) {
  if (rows.length === 0) return null;
  return <ListGroup title={title}>{rows.map((row) => <Row key={row.id} row={row} />)}</ListGroup>;
}

/** What it is, its number or amount, and what there is to know. With large text the amount goes below the name. */
function Row({ row: { icon, tone, title, figure, about, route } }: { row: HomeRow }) {
  const content = (
    <>
      <IconCircle name={icon} tone={tone} size={36} />
      <View style={styles.main}>
        <View style={styles.head}>
          <Text style={styles.title}>{title}</Text>
          {figure ? <Text style={styles.figure}>{figure}</Text> : null}
        </View>
        {about ? <Muted>{about}</Muted> : null}
      </View>
    </>
  );
  if (route === null) return <View style={styles.row} accessible>{content}</View>;
  return (
    <Pressable onPress={() => router.push(route as Href)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
      {content}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: 2 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: spacing.md },
  title: { flexShrink: 1, fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  figure: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
});
