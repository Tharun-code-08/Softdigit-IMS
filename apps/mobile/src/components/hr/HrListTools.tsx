import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Muted } from '@/components/ui';
import { spacing } from '@/theme';

/**
 * The line above a list of Approvals: what can be done with it, and the button that makes a file of it. It goes into the list
 * (`header`): above it, large text would leave no room for the rows.
 */
export function HrListTools({ hint, exporting, onExport, children }: { hint: string; exporting: boolean; onExport: () => void; children?: ReactNode }) {
  return (
    <View style={styles.tools}>
      <Muted style={styles.hint}>{hint}</Muted>
      {children}
      <Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={exporting} accessibilityLabel="Export this list as a file" onPress={onExport} />
    </View>
  );
}

const styles = StyleSheet.create({
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm },
  hint: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
});
