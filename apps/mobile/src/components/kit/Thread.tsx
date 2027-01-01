import { useEffect, useRef, type ReactElement } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { spacing } from '@/theme';

/** Once what was added is laid out. */
const SETTLE_MS = 50;

/**
 * The messages of a conversation, the newest at the bottom: it goes down to the end each time something is added there. What is
 * above the first message and below the last one, such as a draft to approve, scrolls with them.
 */
export function Thread<T>({ rows, rowId, renderRow, newest, header, footer, growsUp = false }: {
  rows: T[];
  rowId: (row: T) => string;
  renderRow: (row: T, index: number) => ReactElement;
  /** Another text each time something has come to stand at the end. */
  newest: string;
  header?: ReactElement;
  footer?: ReactElement;
  /** Older messages can be added above: what is being read then stays where it is. */
  growsUp?: boolean;
}) {
  const list = useRef<FlatList<T>>(null);
  useEffect(() => {
    const timer = setTimeout(() => list.current?.scrollToEnd({ animated: true }), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [newest]);
  return (
    <FlatList
      ref={list}
      data={rows}
      keyExtractor={rowId}
      renderItem={({ item, index }) => renderRow(item, index)}
      contentContainerStyle={styles.rows}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      maintainVisibleContentPosition={growsUp ? { minIndexForVisible: 1 } : undefined}
      keyboardShouldPersistTaps="handled"
    />
  );
}

const styles = StyleSheet.create({ rows: { padding: spacing.base, gap: spacing.sm } });
