import { StyleSheet, View } from 'react-native';
import { HrText } from '@/components/hr/HrParts';
import { colors, radius, spacing } from '@/theme';

/** What follows from a change, said before it is saved. It is read out when it becomes something else. */
export function HrWhatHappens({ effects }: { effects: readonly string[] }) {
  return (
    <View accessibilityLiveRegion="polite">
      {effects.length > 0 ? (
        <View style={styles.box}>
          <HrText tone="strong">What happens</HrText>
          {effects.map((text) => <HrText key={text}>{`• ${text}`}</HrText>)}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.infoLight },
});
