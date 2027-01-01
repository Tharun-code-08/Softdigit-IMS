import { useEffect, useRef, type ReactElement } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { afterMove, goesDown, OPENED, type ThreadOf } from '@/lib/kit/thread-end';
import { spacing } from '@/theme';

/** Once what was added is laid out. */
const SETTLE_MS = 50;

/**
 * The messages of a conversation, the newest at the bottom: it goes down to the end when something is added there, but not for somebody who reads
 * further up, unless they have written it themselves (rules in lib/kit/thread-end). What is above the first message and below the last one, such as a
 * draft to approve, scrolls with them.
 */
export function Thread<T>({ rows, rowId, renderRow, talk, newest, written, header, footer, growsUp = false }: ThreadOf & {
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
  const place = useRef(OPENED);
  const before = useRef<ThreadOf>({ talk, written });
  useEffect(() => {
    const isAsked = goesDown(place.current, before.current, { talk, written });
    if (talk !== before.current.talk) place.current = OPENED;
    before.current = { talk, written };
    if (!isAsked) return;
    place.current = { ...place.current, atEnd: true };
    const timer = setTimeout(() => list.current?.scrollToEnd({ animated: true }), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [talk, newest, written]);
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
      onScroll={({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }) => {
        place.current = afterMove(place.current, { offset: contentOffset.y, inView: layoutMeasurement.height, whole: contentSize.height });
      }}
      keyboardShouldPersistTaps="handled"
    />
  );
}

const styles = StyleSheet.create({ rows: { padding: spacing.base, gap: spacing.sm } });
