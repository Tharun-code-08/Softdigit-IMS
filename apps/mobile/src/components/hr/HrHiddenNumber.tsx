import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { isInSight, useForgetOutOfSight } from '@/hooks/use-out-of-sight';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import type { HiddenNumberField } from '@/lib/hr/employee-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import { colors, spacing, typography } from '@/theme';

/** Long enough to read why there is no number. */
const WHY_MS = 6_000;

/**
 * A masked number, with the full one on request: the server asks who it is and for the code, and writes down each time. The
 * full one is in this component only, and gone as soon as another page is in front, or the app is not. Its page has HrNoScreenshots.
 * `check`: looks at the full one where it may belong to something else by now, and throws the words to show in place of it.
 */
export function HrHiddenNumber({ employeeId, field, label, masked, check }: { employeeId: string; field: HiddenNumberField; label: string; masked: string | null | undefined; check?: (full: string) => Promise<void> }) {
  // The pay may have been hidden meanwhile, which the record says.
  const { send, isBusy } = useHrSender([hrKeys.histories, hrKeys.employees]);
  const screenOpen = useScreenOpen();
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useFocusEffect(useCallback(() => () => setFull(null), []));
  useForgetOutOfSight(() => setFull(null));
  const action = full ? 'Hide' : 'Show full number';

  async function show() {
    setLoading(true);
    try {
      const sent = await send<{ value: string }>([field], { path: `/employees/${encodeURIComponent(employeeId)}/reveal`, body: { field } });
      if (!sent) return;
      await check?.(sent.data.value);
      if (screenOpen() && isInSight()) setFull(sent.data.value);
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Could not show the number'), 'error', WHY_MS);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.side}>
        <Text style={styles.value} accessibilityLiveRegion="polite">{full ?? masked ?? 'None'}</Text>
        {masked ? <Button label={action} variant="ghost" size="sm" fullWidth={false} loading={loading} disabled={!full && isBusy(field)} accessibilityLabel={`${action}: ${label}`} onPress={() => (full ? setFull(null) : void show())} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // With large text the number goes below its name.
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  label: { flexGrow: 1, flexShrink: 1, flexBasis: 120, fontSize: typography.size.base, color: colors.muted },
  side: { flexGrow: 1, flexShrink: 1, flexBasis: 150, alignItems: 'flex-end' },
  value: { fontSize: typography.size.base, fontWeight: '500', color: colors.text, textAlign: 'right' },
});
