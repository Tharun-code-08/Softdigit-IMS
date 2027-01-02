import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Badge, IconCircle } from '@/components/ui';
import { switchApp, useUsableApps } from '@/hooks/use-apps';
import { useHrWaiting } from '@/hooks/use-hr-waiting';
import { phoneApp, type PhoneAppId } from '@/lib/apps/manifest';
import { otherApps } from '@/lib/apps/resolve';
import { waitingWords } from '@/lib/hr/approval-counts';
import { countLabel } from '@/lib/notification-rules';
import { colors, spacing, typography } from '@/theme';

/** The name is only 24 high. The title below it opens nothing, so a tap on its upper part counts for the name. */
const BESIDE = { top: 8, bottom: 16, left: 8, right: 8 };

const DESCRIPTIONS: Record<PhoneAppId, string> = {
  inventory: 'Products, stock, buying and selling',
  accounting: 'What customers owe, what you owe, cash and profit',
  crm: 'Who to call, leads, deals and chats',
  hr: 'What waits for an answer about your staff',
};

/**
 * The app name above a main screen's title (mobile 2.1, approved choice 2). Tapping it lists the
 * apps this person can open. With only one app there is nothing to switch to: just the name.
 */
export function AppSwitcher({ current }: { current: PhoneAppId }) {
  const usable = useUsableApps();
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  // Counted without this app: while the settings are not known only Inventory is, and that is the way out of the others.
  if (otherApps(current, usable).length === 0) return null;

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={BESIDE}
        style={styles.chip}
        accessibilityRole="button"
        accessibilityLabel={`${phoneApp(current).title}. Switch app`}
        testID="app-switcher"
      >
        <Text style={styles.chipText}>{phoneApp(current).title}</Text>
        <Ionicons name="chevron-down" size={14} color={colors.primaryText} />
      </Pressable>
      <AppModal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close">
          <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Text style={styles.title} accessibilityRole="header">Switch app</Text>
            {usable.map((id) => {
              const Row = id === 'hr' ? HrRow : AppRow;
              return (
                <Row
                  key={id}
                  id={id}
                  selected={id === current}
                  onPress={() => {
                    setOpen(false);
                    if (id !== current) switchApp(id);
                  }}
                />
              );
            })}
          </View>
        </Pressable>
      </AppModal>
    </>
  );
}

type RowProps = { id: PhoneAppId; selected: boolean; onPress: () => void };

/** `waiting`: how many wait there for an answer. */
function AppRow({ id, selected, onPress, waiting = 0 }: RowProps & { waiting?: number }) {
  const app = phoneApp(id);
  return (
    <Pressable
      style={[styles.row, selected && styles.rowSelected]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={waiting > 0 ? `${app.title}, ${waitingWords(waiting)}` : app.title}
    >
      <IconCircle name={app.icon} tone={selected ? 'primary' : 'default'} size={40} />
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{app.title}</Text>
        <Text style={styles.rowHint}>{DESCRIPTIONS[id]}</Text>
      </View>
      {waiting > 0 ? <Badge label={countLabel(waiting)} tone="primary" /> : null}
      {selected ? <Ionicons name="checkmark" size={22} color={colors.primaryText} /> : null}
    </Pressable>
  );
}

/** HR with the number that waits. The rows are there only while the list is open, so only then is it asked for. */
function HrRow(props: RowProps) {
  const waiting = useHrWaiting() ?? 0;
  return <AppRow {...props} waiting={waiting} />;
}

const styles = StyleSheet.create({
  // Over the title, or the title would take the tap.
  chip: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', marginBottom: 2, minHeight: 24, zIndex: 1 },
  chipText: { color: colors.primaryText, fontSize: typography.size.sm, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: spacing.lg, gap: spacing.sm },
  title: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text, marginBottom: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: 12, minHeight: 56 },
  rowSelected: { backgroundColor: colors.primaryLight },
  rowText: { flex: 1 },
  rowTitle: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  rowHint: { fontSize: typography.size.sm, color: colors.muted },
});
