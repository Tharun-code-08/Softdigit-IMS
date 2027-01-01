import { useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hrKeys } from '@/lib/hr/hr-keys';
import { colors, spacing } from '@/theme';

/** What stands on a page of payroll that is no list, below the tabs of HrPayrollGate. A pull reads all of payroll again. */
export function HrPayScroll({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  // Not what a query says: that is true too while it reads again by itself.
  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    await queryClient.invalidateQueries({ queryKey: hrKeys.payroll });
    setPulled(false);
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      // The last card stays clear of the navigation bar of the phone.
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void refresh()} tintColor={colors.primary} />}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { gap: spacing.md } });
