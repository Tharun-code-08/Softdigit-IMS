import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { HrText } from '@/components/hr/HrParts';
import { CHANGE_WORDS, changeText } from '@/lib/hr/change-words';
import { companyToday } from '@/lib/hr/clock';
import type { PayChange } from '@/lib/hr/pay-types';
import { colors, spacing } from '@/theme';

/** Changes of pay and of accounts that count only once the Owner has said yes. The website's payroll/waits-note. */

function Note({ icon, children }: { icon: ComponentProps<typeof Ionicons>['name']; children: string }) {
  return (
    <View style={styles.note} accessible>
      <Ionicons name={icon} size={18} color={colors.muted} />
      <View style={styles.words}><HrText>{children}</HrText></View>
    </View>
  );
}

/** In a window whose change waits, before it is saved. After it: `isWaiting` of the answer (lib/hr/pay-types) with `CHANGE_WORDS.sent`. */
export const HrWaitsNote = ({ what }: { what: 'amount' | 'account' }) => <Note icon="information-circle-outline">{CHANGE_WORDS.before(what)}</Note>;

/** What waits for the Owner, and what was refused lately. Nothing when there is neither. */
export function HrChangeList({ changes }: { changes: readonly PayChange[] }) {
  if (changes.length === 0) return null;
  const today = companyToday();
  return <View style={styles.list}>{changes.map((change) => <Note key={change.id} icon={change.refused ? 'close-circle-outline' : 'time-outline'}>{changeText(change, today)}</Note>)}</View>;
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', gap: spacing.sm },
  words: { flex: 1 },
  list: { gap: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.md },
});
