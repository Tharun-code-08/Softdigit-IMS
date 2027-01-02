import type { ReactElement, ReactNode } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailField } from '@/components/DetailField';
import { Fold } from '@/components/kit/Fold';
import { Buttons } from '@/components/kit/Parts';
import { TopButton } from '@/components/kit/TopButton';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Button, Muted } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import type { Status } from '@/lib/kit/status';
import { colors, spacing, typography } from '@/theme';

/** The lists of the app: what stands above the rows, the rows with all their states, and a row for what is a wide table on the website. */

type Empty = Parameters<typeof PagedList>[0]['empty'];

/** Which part of a list is shown, in words, with the way back to all of it and to the other filters. `onFilter` opens them, `about` names them for a screen reader. */
export function FilterLine({ shown, isFiltered, onShowAll, onFilter, about }: { shown?: string; isFiltered: boolean; onShowAll: () => void; onFilter?: () => void; about: string }) {
  return (
    <View style={styles.line}>
      <Muted style={styles.shown}>{shown ?? ''}</Muted>
      {isFiltered ? <Button label="Show everything" variant="ghost" size="sm" fullWidth={false} onPress={onShowAll} /> : null}
      {onFilter ? <Button label="Filter" icon="filter-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Filter ${about}`} onPress={onFilter} /> : null}
    </View>
  );
}

type Props<T> = {
  /** From hooks/use-paged-list, or hooks/use-whole-list. */
  list: PagedListState<T>;
  renderItem: (row: T) => ReactElement;
  /** The name of the list inside a sentence, such as "the sales orders". */
  about: string;
  /**
   * Which part of the list it is, such as `JSON.stringify(asked)`: another part begins at its first row. Never as the `key` of
   * this whole list, or the keyboard would close while somebody types a search.
   */
  part: string;
  /** While the company has nothing of it. With `add` it also offers that. */
  empty: Empty;
  /**
   * Makes a new one: "New order" in the bar on top, and below the words of an empty list. Null for whoever may not. Left out,
   * the page sees to the bar on top itself.
   */
  add?: { label: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void } | null;
  /** `value`: what the address says. `onSearch`: writes it there. Left out where the server cannot search this list. */
  search?: { value?: string; placeholder: string; onSearch: (typed: string) => void };
  /** Chips, a shop or a month. They stay where they are while another part of the list loads. */
  children?: ReactNode;
  /** What is chosen, in words. */
  shown?: string;
  isFiltered?: boolean;
  onShowAll?: () => void;
  onFilter?: () => void;
  /** Above the first row, and away with it: what can be done with all of the list, or a sum. */
  header?: ReactElement;
  /** Below the list, such as what can be done with the chosen rows (ListBar). */
  bar?: ReactNode;
  /** As in PagedList: fewer rows stay drawn when there are thousands of them. */
  windowSize?: number;
};

/** The whole page of a list below its title, inside a Screen. The search and the filters stand in the address (hooks/use-list-address). */
export function ListPage<T>({ list, renderItem, about, part, empty, add, search, children, shown, isFiltered = false, onShowAll, onFilter, header, bar, windowSize }: Props<T>) {
  const insets = useSafeAreaInsets();
  const room = useAskAiRoom();
  const nothingFound: Empty = { icon: 'search-outline', title: 'Nothing found', message: 'Search for something else, choose other filters, or show everything.', ...(onShowAll ? { actionLabel: 'Show everything', onAction: onShowAll } : {}) };
  const nothingYet: Empty = add ? { actionLabel: add.label, onAction: add.onPress, ...empty } : empty;
  return (
    <>
      {add === undefined ? null : <Stack.Screen options={{ headerRight: add ? () => <TopButton label={add.label} icon={add.icon ?? 'add'} onPress={add.onPress} /> : undefined }} />}
      {search ? <SearchBar initial={search.value ?? ''} placeholder={search.placeholder} onSearch={(typed) => search.onSearch(typed.trim())} /> : null}
      {children}
      {shown || onFilter || (isFiltered && onShowAll) ? <FilterLine shown={shown} isFiltered={isFiltered && onShowAll !== undefined} onShowAll={() => onShowAll?.()} onFilter={onFilter} about={about} /> : null}
      <PagedList
        key={part}
        list={list}
        renderItem={renderItem}
        header={list.view === 'rows' ? header : undefined}
        windowSize={windowSize}
        failedMessage={`Could not load ${about}.`}
        empty={isFiltered ? nothingFound : nothingYet}
        // The last row stays clear of the navigation bar of the phone, and of the button of Ask AI.
        contentContainerStyle={[styles.rows, { paddingBottom: (bar ? 0 : insets.bottom) + spacing.xl + room }]}
      />
      {bar}
    </>
  );
}

/** What can be done with the chosen rows. It goes to both edges of a page with the usual room around it, and leaves room for the round button of Ask AI where that lies over the page. */
export function ListBar({ words, children }: { words: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const room = useAskAiRoom();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.md }, room > 0 && { paddingRight: spacing.base + room, minHeight: room + spacing.base + insets.bottom }]}>
      <Text style={styles.count} accessibilityLiveRegion="polite">{words}</Text>
      {children}
    </View>
  );
}

export type Fact = { label: string; value: string | number | null | undefined };
/**
 * One row of what is a wide table on the website: who or what it is with the one thing that matters most, and after a tap
 * every other column with its name, and the buttons.
 */
export function FoldedRow({ title, text, statuses, facts, open, children }: {
  title: string;
  /** The column that matters most, such as "20 days present, 1 absent". */
  text: string;
  statuses?: readonly Status[];
  /** The other columns, in the order of the website. */
  facts: readonly Fact[];
  /** The page of this row. */
  open?: { label: string; onPress: () => void };
  /** More buttons. */
  children?: ReactNode;
}) {
  return (
    <Fold title={title} summary={text} statuses={statuses}>
      {facts.map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
      {open || children ? (
        <Buttons>
          {open ? <Button label={open.label} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${open.label}: ${title}`} onPress={open.onPress} /> : null}
          {children}
        </Buttons>
      ) : null}
    </Fold>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm, marginBottom: spacing.sm },
  shown: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  rows: { gap: spacing.sm },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: -spacing.base,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  count: { flexGrow: 1, flexShrink: 1, flexBasis: 90, fontSize: typography.size.base, fontWeight: '600', color: colors.text },
});
