import { StyleSheet, Text } from 'react-native';
import { OpenCard } from '@/components/kit/OpenCard';
import { colors, typography } from '@/theme';

/** What one customer owes, or what one supplier is owed, in an ageing report. It opens their page. */
export function OwedRow({ name, text, amount, isLate, hint, onPress }: { name: string; text: string; amount: string; isLate: boolean; hint: string; onPress: () => void }) {
  return (
    <OpenCard title={name} about={text} hint={hint} onPress={onPress}>
      <Text style={[styles.amount, isLate && styles.late]}>{amount}</Text>
    </OpenCard>
  );
}

const styles = StyleSheet.create({
  amount: { fontSize: typography.size.md, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  late: { color: colors.danger },
});
