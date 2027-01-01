import { StyleSheet, View } from 'react-native';
import { KpiTile } from '@/components/ui';
import { spacing } from '@/theme';

/** The sums of a report, over all its rows and not only those on the phone. Two stand beside each other. */
export function ReportTiles({ tiles }: { tiles: readonly { label: string; value: string | number; caption?: string }[] }) {
  return <View style={styles.tiles}>{tiles.map(({ label, value, caption }) => <KpiTile key={label} label={label} value={value} caption={caption} />)}</View>;
}

const styles = StyleSheet.create({ tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.xs } });
