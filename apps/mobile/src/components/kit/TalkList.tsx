import type { ReactElement } from 'react';
import { FlatList, type StyleProp, type ViewStyle } from 'react-native';

/**
 * What was said, such as a chat. It is drawn from its end, so the newest is in view at once and stays there when the keyboard
 * comes up. Given the newest first. It has no pages and no pull: the page reads the talk as a whole and looks for news itself.
 */
export function TalkList<T>({ newestFirst, rowId, renderItem, before, contentContainerStyle }: {
  newestFirst: T[];
  rowId: (row: T) => string;
  renderItem: (row: T) => ReactElement;
  /** Above the oldest. */
  before?: ReactElement;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <FlatList
      inverted
      data={newestFirst}
      keyExtractor={rowId}
      renderItem={({ item }) => renderItem(item)}
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps="handled"
      // Drawn from the end, the foot of the list is its top.
      ListFooterComponent={before}
    />
  );
}
