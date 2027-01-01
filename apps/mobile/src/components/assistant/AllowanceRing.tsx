import { Pressable, StyleSheet } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { showToast } from '@/components/Toast';
import { usageWords, type AssistantUsage } from '@/lib/assistant';
import { colors } from '@/theme';

const SIZE = 24;
const RADIUS = 9;
const LENGTH = 2 * Math.PI * RADIUS;
/** Long enough to read the sentence. */
const READING_MS = 5000;

/** The share of the month's AI allowance used; a tap says it in words. Never money. */
export function AllowanceRing({ usage }: { usage: AssistantUsage }) {
  const color = usage.state === 'reached' ? colors.danger : usage.state === 'near' ? colors.warning : colors.primary;
  const used = Math.min(100, Math.max(0, usage.percentUsed));
  return (
    <Pressable
      onPress={() => showToast(usageWords(usage), 'info', READING_MS)}
      hitSlop={8}
      style={styles.button}
      accessibilityRole="button"
      accessibilityLabel={usageWords(usage)}
    >
      <Svg width={SIZE} height={SIZE}>
        <G rotation={-90} origin={`${SIZE / 2}, ${SIZE / 2}`}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={colors.border} strokeWidth={3} fill="none" />
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={color} strokeWidth={3} fill="none" strokeDasharray={`${LENGTH} ${LENGTH}`} strokeDashoffset={LENGTH * (1 - used / 100)} />
        </G>
      </Svg>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
