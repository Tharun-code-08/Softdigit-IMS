import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { colors, spacing, typography } from '@/theme';

/** Chart series colours, in order. */
export const chartColors = [colors.chart1, colors.chart2, colors.chart3, colors.chart4, colors.chart5, colors.chart6];

/** With larger text than this the legend has no room beside the ring. */
const LARGE_TEXT = 1.3;

export type Segment = { label: string; value: number; color?: string };

/**
 * Donut with the total in the middle and a legend with percentages.
 * Segments under 2% are merged into "Other" so slivers stay readable.
 */
export function DonutChart({
  segments,
  centerLabel,
  centerValue,
  size = 176,
  thickness = 24,
  layout = 'stacked',
}: {
  segments: Segment[];
  centerLabel: string;
  centerValue: string;
  size?: number;
  thickness?: number;
  /** side: legend to the right of the ring (compact). */
  layout?: 'stacked' | 'side';
}) {
  const isBeside = useWindowDimensions().fontScale <= LARGE_TEXT && layout === 'side';
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const merged = mergeSmall(segments, total);
  const r = (size - thickness) / 2;
  const circumference = 2 * Math.PI * r;
  const gap = merged.length > 1 ? 3 : 0;
  let offset = 0;

  return (
    <View
      style={isBeside ? styles.donutWrapSide : styles.donutWrap}
      accessible
      accessibilityLabel={`${centerLabel} ${centerValue}. ${merged
        .map((s) => `${s.label} ${s.value}, ${pct(s.value, total)}`)
        .join('; ')}`}
    >
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size}>
          <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
            <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.borderLight} strokeWidth={thickness} fill="none" />
            {total > 0
              ? merged.map((s, i) => {
                  const length = (s.value / total) * circumference;
                  const dash = Math.max(0, length - gap);
                  const el = (
                    <Circle
                      key={s.label}
                      cx={size / 2}
                      cy={size / 2}
                      r={r}
                      stroke={s.color ?? chartColors[i % chartColors.length]}
                      strokeWidth={thickness}
                      strokeDasharray={`${dash} ${circumference - dash}`}
                      strokeDashoffset={-offset}
                      strokeLinecap="butt"
                      fill="none"
                    />
                  );
                  offset += length;
                  return el;
                })
              : null}
          </G>
        </Svg>
        <View style={styles.donutCenter} pointerEvents="none">
          <Text style={styles.donutCenterLabel} maxFontSizeMultiplier={typography.most.chip}>{centerLabel}</Text>
          <Text style={styles.donutCenterValue} numberOfLines={1} adjustsFontSizeToFit>
            {centerValue}
          </Text>
        </View>
      </View>
      <View style={isBeside ? styles.legendSide : styles.legend}>
        {merged.map((s, i) => (
          <View key={s.label} style={styles.legendRow}>
            <View style={[styles.legendDot, { backgroundColor: s.color ?? chartColors[i % chartColors.length] }]} />
            <Text style={styles.legendLabel}>{s.label}</Text>
            <Text style={styles.legendValue}>{s.value}</Text>
            <Text style={styles.legendPct}>{pct(s.value, total)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Paired columns per period (for example receipts vs issues by month). */
export function ColumnChart({
  periods,
  series,
  height = 140,
}: {
  periods: string[];
  series: { label: string; color: string; values: number[] }[];
  height?: number;
}) {
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  return (
    <View>
      <View style={styles.colLegend}>
        {series.map((s) => (
          <View key={s.label} style={styles.colLegendItem}>
            <View style={[styles.legendDot, { backgroundColor: s.color }]} />
            <Text style={styles.colLegendText}>{s.label}</Text>
          </View>
        ))}
      </View>
      <View
        style={[styles.colPlot, { height }]}
        accessible
        accessibilityLabel={periods
          .map((p, i) => `${p}: ${series.map((s) => `${s.values[i] ?? 0} ${s.label.toLowerCase()}`).join(', ')}`)
          .join('; ')}
      >
        {/* Grid lines at quarters. */}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <View key={f} style={[styles.gridLine, { bottom: `${f * 100}%` }]} />
        ))}
        {periods.map((p, i) => (
          <View key={p} style={styles.colGroup}>
            <View style={styles.colBars}>
              {series.map((s) => {
                const v = s.values[i] ?? 0;
                return (
                  <View
                    key={s.label}
                    style={[
                      styles.col,
                      { backgroundColor: s.color, height: v > 0 ? `${Math.max(5, (v / max) * 100)}%` : 0 },
                    ]}
                  />
                );
              })}
            </View>
          </View>
        ))}
      </View>
      <View style={styles.colLabels}>
        {periods.map((p) => (
          <Text key={p} style={styles.colLabel}>
            {p}
          </Text>
        ))}
      </View>
    </View>
  );
}

function pct(value: number, total: number): string {
  return total > 0 ? `${Math.round((value / total) * 100)}%` : '0%';
}

function mergeSmall(segments: Segment[], total: number): Segment[] {
  if (total <= 0) return segments;
  const sorted = [...segments].sort((a, b) => b.value - a.value);
  const big = sorted.filter((s, i) => i < 5 && s.value / total >= 0.02);
  const rest = sorted.filter((s) => !big.includes(s));
  const other = rest.reduce((sum, s) => sum + s.value, 0);
  return other > 0 ? [...big, { label: 'Other', value: other, color: colors.muted }] : big;
}

const styles = StyleSheet.create({
  donutWrap: { alignItems: 'center' },
  donutWrapSide: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  legendSide: { flex: 1, gap: spacing.sm },
  donutCenter: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  donutCenterLabel: { fontSize: typography.size.xs, color: colors.muted, fontWeight: '500' },
  donutCenterValue: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  legend: { alignSelf: 'stretch', marginTop: spacing.base, gap: spacing.sm },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendLabel: { flex: 1, fontSize: typography.size.base, color: colors.text },
  legendValue: { fontSize: typography.size.base, fontWeight: '600', color: colors.text, minWidth: 32, textAlign: 'right' },
  legendPct: { fontSize: typography.size.sm, color: colors.muted, minWidth: 40, textAlign: 'right' },
  colLegend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.base, marginBottom: spacing.md },
  colLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  colLegendText: { fontSize: typography.size.xs, color: colors.muted },
  colPlot: { flexDirection: 'row', alignItems: 'flex-end', borderBottomWidth: 1, borderBottomColor: colors.border },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  colGroup: { flex: 1, height: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  colBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: '100%' },
  col: { width: 12, borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  colLabels: { flexDirection: 'row', marginTop: 6 },
  colLabel: { flex: 1, textAlign: 'center', fontSize: typography.size.xs, color: colors.muted },
});
