import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { QuickParty, type PartyKind } from '@/components/QuickParty';
import { Button, Muted } from '@/components/ui';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useRecentPicks } from '@/hooks/use-recent-picks';
import { describeError } from '@/lib/errors';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const RIGHT: Record<PartyKind, string> = { customer: 'shop:write', supplier: 'supplier:write' };

/**
 * What a form offers around the search of CustomerPicker and SupplierPicker: the last five that were picked above it, and "Add
 * new" below. `adds` left out: only the search, as at the till.
 */
export function PartyAdds<T extends { id: string; isActive: boolean }>({ kind, typed, adds, nameOf, read, refuses, onPick, children }: {
  kind: PartyKind;
  /** What stands in the search. */
  typed: string;
  /** `shopId`: the shop of the document, '' while none is chosen. */
  adds?: { shopId: string };
  nameOf: (party: T) => string;
  read: (id: string) => Promise<T>;
  /** Why one that was picked elsewhere cannot be picked here. */
  refuses?: (party: T) => string | null;
  onPick: (party: T) => void;
  children: (pick: (party: T) => void) => ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const { picks, remember, forget } = useRecentPicks(adds ? kind : null);
  const [isAdding, setAdding] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  function pick(party: T) {
    setProblem(null);
    remember({ id: party.id, title: nameOf(party) });
    onPick(party);
  }

  /** For one that did not come out of the search, which offers only those that can be picked. */
  function pickChecked(party: T) {
    const why = party.isActive ? (refuses?.(party) ?? null) : `${nameOf(party)} is switched off.`;
    if (!why) return pick(party);
    setProblem(why);
    if (!party.isActive) forget(party.id);
  }

  /** Read anew: the shop, the state or the name can be another one since, or the party is gone. */
  async function pickAgain(id: string, title: string) {
    if (reading) return;
    setReading(id);
    setProblem(null);
    try {
      pickChecked(await read(id));
    } catch (error) {
      const refusal = describeError(error);
      if (refusal.status === 404) forget(id);
      setProblem(refusal.status === 404 ? `${title} is no longer there.` : refusal.message);
    } finally {
      setReading(null);
    }
  }

  const canAdd = adds !== undefined && !isReadOnly && hasPermission(user, RIGHT[kind]);
  return (
    <View>
      {picks.length > 0 && !typed.trim() ? (
        <View style={styles.recent}>
          <Muted>Picked lately</Muted>
          <View style={styles.chips}>
            {picks.map(({ id, title }) => (
              <Pressable key={id} onPress={() => void pickAgain(id, title)} disabled={reading !== null} style={({ pressed }) => [styles.chip, pressed && styles.pressed, reading === id && styles.reading]} accessibilityRole="button" accessibilityLabel={`Choose ${title}`}>
                <Text style={styles.name}>{title}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {problem ? <Text style={styles.problem} accessibilityLiveRegion="polite">{problem}</Text> : null}
      {children(pick)}
      {canAdd ? <Button label={`Add new ${kind}`} icon="add" variant="secondary" size="sm" onPress={() => setAdding(true)} /> : null}
      {isAdding && adds ? <QuickParty kind={kind} typed={typed} shopId={adds.shopId} read={read} onAdded={pickChecked} onClose={() => setAdding(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  recent: { gap: spacing.xs, marginBottom: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.fieldBorder, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.pressed },
  reading: { opacity: 0.5 },
  name: { fontSize: typography.size.base, color: colors.text },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});
