import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrStatus, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import type { HomeRow } from '@/lib/hr/home-rows';
import type { NameList } from '@/lib/hr/home-types';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, radius, spacing, typography } from '@/theme';

/** Rows and names that lead to another page of HR. Each has the address of the website and says so when this app has no such page. */

const ON_WEBSITE = 'On the website';
const isHere = (to: string) => hrRouteFor(to) !== null;

/** A number, or something by its name, with the page where one does something about it. */
export function HrRow({ title, text, count, status, to, isPart = false }: HomeRow) {
  const body = (
    <>
      <View style={styles.main}>
        <View style={styles.words}>
          <Text style={[styles.title, text !== undefined && styles.strong]}>{title}</Text>
          {text ? <Text style={styles.text}>{text}</Text> : null}
          {to && !isHere(to) ? <Text style={styles.text}>{ON_WEBSITE}</Text> : null}
        </View>
        {status ? <HrStatus status={status} /> : null}
      </View>
      {count !== undefined ? <Text style={styles.count}>{count}</Text> : null}
      {to ? <Ionicons name={isHere(to) ? 'chevron-forward' : 'open-outline'} size={18} color={colors.muted} /> : null}
    </>
  );
  const look = [styles.row, isPart && styles.part];
  if (!to) return <View style={look} accessible>{body}</View>;
  return (
    <Pressable onPress={() => openHrAddress(to)} style={({ pressed }) => [...look, pressed && styles.pressed]} accessibilityRole="button">
      {body}
    </Pressable>
  );
}

export const HrRows = ({ rows }: { rows: readonly HomeRow[] }) => rows.map((row, index) => <HrRow key={index} {...row} />);

type NamesProps = { list: NameList; /** The address about one of them. */ to: (id: string) => string };
/** People by name, each with the page where one looks at them. */
export function HrNames({ list: { count, people }, to }: NamesProps) {
  const more = count - people.length;
  const areHere = people.every(({ id }) => isHere(to(id)));
  return (
    <>
      <View style={styles.names}>
        {people.map(({ id, name }) => (
          <Pressable key={id} onPress={() => openHrAddress(to(id))} hitSlop={spacing.xs} style={({ pressed }) => [styles.name, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.nameText}>{name}</Text>
          </Pressable>
        ))}
      </View>
      {more > 0 ? <HrText tone="muted">{`and ${more} more`}</HrText> : null}
      {areHere ? null : <HrText tone="muted">A name opens on the website.</HrText>}
    </>
  );
}

/** The same under what they have in common. Nothing while there is nobody. `all`: the page that has everybody. */
export function HrNameRow({ title, list, to, all }: NamesProps & { title: string; all?: { label: string; to: string } }) {
  if (list.count === 0) return null;
  return (
    <View style={styles.people}>
      <Text style={[styles.title, styles.strong]}>{`${title}: ${list.count}`}</Text>
      <HrNames list={list} to={to} />
      {all ? <Button label={isHere(all.to) ? all.label : `${all.label}, on the website`} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${all.label}: ${title}`} onPress={() => openHrAddress(all.to)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Under a line that parts it from what stands above.
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  part: { marginLeft: spacing.base },
  pressed: { backgroundColor: colors.pressed },
  // With large text the status goes below the words instead of squeezing them.
  main: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 130, gap: 2 },
  title: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  strong: { fontWeight: '600' },
  text: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  count: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  people: { gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  names: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  name: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  nameText: { fontSize: typography.size.base, fontWeight: '500', color: colors.primaryText },
});
