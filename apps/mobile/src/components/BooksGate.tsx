import type { ReactElement } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { Unavailable } from '@/components/Unavailable';
import { Screen } from '@/components/ui';
import { useBooks } from '@/hooks/use-books';
import type { BooksState } from '@/lib/books-state';
import { colors, spacing } from '@/theme';

/** Shows an accounting report only when it has figures to show; otherwise it says why. */
export function BooksGate({ children }: { children: ReactElement }) {
  const { state, retry } = useBooks();
  return state.kind === 'ready' ? children : <BooksNotice state={state} onRetry={retry} />;
}

function BooksNotice({ state, onRetry }: { state: Exclude<BooksState, { kind: 'ready' }>; onRetry: () => void }) {
  if (state.kind === 'loading') {
    return (
      <Screen>
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </Screen>
    );
  }
  if (state.kind === 'failed') {
    return (
      <Screen>
        <ErrorState message={state.message} onRetry={onRetry} />
      </Screen>
    );
  }
  return <Unavailable icon="calculator-outline" title={state.title} message={state.message} />;
}

const styles = StyleSheet.create({
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
});
