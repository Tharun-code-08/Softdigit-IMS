import { useEffect, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { HrStatuses } from '@/components/hr/HrParts';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Button, IconButton } from '@/components/ui';
import { useHrPeople } from '@/hooks/use-hr-people';
import { personDetails, personLabel, personMarks, refOf, withPerson, type PersonFound, type PersonRef } from '@/lib/hr/people';
import { colors, radius, spacing, typography } from '@/theme';

/** Choosing from the staff: one person, or many. The search runs on the server. */
type Scope = {
  /** 'all' also offers who is in the archive. Everybody who has left is marked either way. */
  state?: 'active' | 'all';
  /** Left out of the list: a person cannot report to themselves. */
  excludeId?: string;
};
type FieldProps = Scope & { label: string; hint?: string; error?: string; disabled?: boolean };

/** One person. `none`: the words for nobody, such as "No manager", when the field can be left empty. */
export function HrPersonField({ label, value, onChange, none, hint, error, disabled = false, ...scope }: FieldProps & { value: PersonRef | null; onChange: (person: PersonRef | null) => void; none?: string }) {
  const [open, setOpen] = useState(false);
  function choose(person: PersonRef | null) {
    onChange(person);
    setOpen(false);
  }
  return (
    <View style={styles.field}>
      <Box label={label} text={value ? personLabel(value) : none ?? 'Choose a person'} isEmpty={!value} hint={hint} error={error} disabled={disabled} onPress={() => setOpen(true)} />
      {open ? <PeopleWindow title={label} chosen={value ? [value] : []} none={none} onPress={(person) => choose(person && refOf(person))} onClose={() => setOpen(false)} {...scope} /> : null}
    </View>
  );
}

/** Many people. `most`: the server takes no more at a time. */
export function HrPeopleField({ label = 'People', value, onChange, most = 200, hint = 'Choose one after the other.', error, disabled = false, ...scope }: Omit<FieldProps, 'label'> & { label?: string; value: readonly PersonRef[]; onChange: (people: PersonRef[]) => void; most?: number }) {
  const [open, setOpen] = useState(false);
  const isFull = value.length >= most;
  const words = value.length === 0 ? 'Choose people' : value.length === 1 ? '1 person' : `${value.length} people`;
  return (
    <View style={styles.field}>
      <Box label={label} text={words} isEmpty={value.length === 0} hint={isFull ? `These are as many as go at a time: ${most}.` : hint} error={error} disabled={disabled} onPress={() => setOpen(true)} />
      {value.length > 0 ? (
        <View style={styles.chosen}>
          {value.map((person) => (
            <Pressable key={person.id} onPress={() => onChange(withPerson(value, person))} disabled={disabled} hitSlop={spacing.xs} style={({ pressed }) => [styles.chip, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Take out ${personLabel(person)}`}>
              <Text style={styles.chipText}>{personLabel(person)}</Text>
              <Ionicons name="close" size={16} color={colors.primaryText} />
            </Pressable>
          ))}
        </View>
      ) : null}
      {open ? (
        <PeopleWindow
          title={label}
          chosen={value}
          isMany
          // Who is chosen can always be taken out again.
          canChoose={(person) => !isFull || value.some(({ id }) => id === person.id)}
          onPress={(person) => (person ? onChange(withPerson(value, person)) : undefined)}
          onClose={() => setOpen(false)}
          {...scope}
        />
      ) : null}
    </View>
  );
}

function Box({ label, text, isEmpty, hint, error, disabled, onPress }: { label: string; text: string; isEmpty: boolean; hint?: string; error?: string; disabled: boolean; onPress: () => void }) {
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed, disabled && styles.off]} accessibilityRole="button" accessibilityLabel={`${label}: ${text}`} accessibilityHint="Opens the list of the staff" accessibilityState={{ disabled }}>
        <Text style={[styles.value, isEmpty && styles.empty]} numberOfLines={2}>{text}</Text>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
      </Pressable>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </>
  );
}

type WindowProps = Scope & {
  title: string;
  chosen: readonly PersonRef[];
  none?: string;
  isMany?: boolean;
  canChoose?: (person: PersonFound) => boolean;
  /** Null: nobody. */
  onPress: (person: PersonFound | null) => void;
  onClose: () => void;
};

/** The whole screen, as the list goes on page by page and the keyboard needs its half. */
function PeopleWindow({ title, chosen, none, isMany = false, canChoose, state = 'active', excludeId, onPress, onClose }: WindowProps) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const list = useHrPeople({ search: typed, state, enabled: true });
  const people = { ...list, rows: list.rows.filter(({ id }) => id !== excludeId) };
  // The page below has to hear that the keyboard goes, or it would keep the room for it.
  useEffect(() => () => Keyboard.dismiss(), []);
  return (
    <AppModal animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      {/* Not the KeyboardAvoider of pages: that one does nothing in a window over a page with a button at its foot. */}
      <KeyboardAvoidingView behavior="padding" style={[styles.window, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <IconButton icon="close" variant="plain" accessibilityLabel="Close" onPress={onClose} />
        </View>
        <View style={styles.search}>
          <SearchBar initial={search} placeholder="Type a name or number…" onSearch={setSearch} />
        </View>
        <PagedList
          key={typed}
          list={people}
          failedMessage="Could not load the list of employees."
          header={none && !typed ? <Row label={none} isChosen={chosen.length === 0} onPress={() => onPress(null)} /> : undefined}
          empty={{ icon: 'people-outline', message: typed ? `No employee matches “${typed}”` : 'No employees to choose' }}
          contentContainerStyle={{ paddingHorizontal: spacing.base, paddingBottom: insets.bottom + spacing.xl }}
          renderItem={(person) => <Row label={person.name} person={person} isMany={isMany} isChosen={chosen.some(({ id }) => id === person.id)} disabled={canChoose?.(person) === false} onPress={() => onPress(person)} />}
        />
        {isMany ? (
          <View style={[styles.foot, { paddingBottom: insets.bottom + spacing.md }]}>
            <Button label={chosen.length > 0 ? `Done (${chosen.length})` : 'Done'} onPress={onClose} />
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </AppModal>
  );
}

function Row({ label, person, isMany = false, isChosen, disabled = false, onPress }: { label: string; person?: PersonFound; isMany?: boolean; isChosen: boolean; disabled?: boolean; onPress: () => void }) {
  const icon = isMany ? (isChosen ? 'checkbox' : 'square-outline') : isChosen ? 'checkmark' : null;
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.off]} accessibilityRole={isMany ? 'checkbox' : 'radio'} accessibilityState={{ checked: isChosen, disabled }}>
      <View style={styles.words}>
        <Text style={[styles.name, isChosen && styles.nameChosen]}>{label}</Text>
        {person ? <Text style={styles.details}>{personDetails(person)}</Text> : null}
        {person ? <HrStatuses statuses={personMarks(person)} /> : null}
      </View>
      {icon ? <Ionicons name={icon} size={22} color={isChosen ? colors.primary : colors.muted} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.text, marginBottom: spacing.xs },
  box: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.md, backgroundColor: colors.card },
  boxPressed: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  off: { opacity: 0.5 },
  value: { flex: 1, fontSize: typography.size.md, color: colors.text },
  empty: { color: colors.muted },
  hint: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted, marginTop: spacing.xs },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
  chosen: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.primaryLight },
  chipText: { flexShrink: 1, fontSize: typography.size.sm, fontWeight: '600', color: colors.primaryText },
  window: { flex: 1, backgroundColor: colors.bg },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, marginBottom: spacing.sm },
  title: { flex: 1, fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  search: { paddingHorizontal: spacing.base },
  foot: { paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  words: { flex: 1, gap: 2 },
  name: { fontSize: typography.size.md, color: colors.text },
  nameChosen: { fontWeight: '600', color: colors.primaryText },
  details: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  pressed: { backgroundColor: colors.pressed },
});
