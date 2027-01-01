import type { ReactElement, ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailField } from '@/components/DetailField';
import { HrFold } from '@/components/hr/HrFold';
import { HrButtons } from '@/components/hr/HrParts';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Button, Muted } from '@/components/ui';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import type { StatusName } from '@/lib/hr/status-words';
import { colors, spacing, typography } from '@/theme';

/** The lists of HR: what stands above the rows, the rows with all their states, and a row for what is a wide table on the website. */

type Empty = Parameters<typeof PagedList>[0]['empty'];

/** Which part of a list is shown, in words, with the way back to all of it and to the other filters. `onFilter` opens them, `about` names them for a screen reader. */
export function HrFilterLine({ shown, isFiltered, onShowAll, onFilter, about }: { shown?: string; isFiltered: boolean; onShowAll: () => void; onFilter?: () => void; about: string }) {
  return (
    <View style={styles.line}>
      <Muted style={styles.shown}>{shown ?? ''}</Muted>
      {isFiltered ? <Button label="Show everything" variant="ghost" size="sm" fullWidth={false} onPress={onShowAll} /> : null}
      {onFilter ? <Button label="Filter" icon="filter-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Filter ${about}`} onPress={onFilter} /> : null}
    </View>
  );
}

type Props<T> = {
  /** From hooks/use-paged-list, with `sizeParam: 'take'` and a name from lib/hr/hr-keys. */
  list: PagedListState<T>;
  renderItem: (row: T) => ReactElement;
  /** The name of the list inside a sentence, such as "the employees". */
  about: string;
  /**
   * Which part of the list it is, such as `JSON.stringify(asked)`: another part begins at its first row. Never as the `key` of
   * this whole list, or the keyboard would close while somebody types a search.
   */
  part: string;
  /** While the company has nothing of it. */
  empty: Empty;
  /** `value`: what the address says. `onSearch`: writes it there. */
  search?: { value?: string; placeholder: string; onSearch: (typed: string) => void };
  /** Chips, a shop or a month. They stay where they are while another part of the list loads. */
  children?: ReactNode;
  /** What is chosen, in words. */
  shown?: string;
  isFiltered?: boolean;
  onShowAll?: () => void;
  onFilter?: () => void;
  /** Above the first row, and away with it: HrListTools with the export, or a sum. */
  header?: ReactElement;
  /** Below the list, such as what can be done with the chosen rows (HrListBar). */
  bar?: ReactNode;
};

/** The whole page of a list below its title. The search and the filters stand in the address (hooks/use-hr-address). */
export function HrList<T>({ list, renderItem, about, part, empty, search, children, shown, isFiltered = false, onShowAll, onFilter, header, bar }: Props<T>) {
  const insets = useSafeAreaInsets();
  const nothingFound: Empty = { icon: 'search-outline', title: 'Nothing found', message: 'Search for something else, choose other filters, or show everything.', ...(onShowAll ? { actionLabel: 'Show everything', onAction: onShowAll } : {}) };
  return (
    <>
      {search ? <SearchBar initial={search.value ?? ''} placeholder={search.placeholder} onSearch={(typed) => search.onSearch(typed.trim())} /> : null}
      {children}
      {shown || onFilter || (isFiltered && onShowAll) ? <HrFilterLine shown={shown} isFiltered={isFiltered && onShowAll !== undefined} onShowAll={() => onShowAll?.()} onFilter={onFilter} about={about} /> : null}
      <PagedList
        key={part}
        list={list}
        renderItem={renderItem}
        header={list.view === 'rows' ? header : undefined}
        failedMessage={`Could not load ${about}.`}
        empty={isFiltered ? nothingFound : empty}
        // The last row stays clear of the navigation bar of the phone.
        contentContainerStyle={[styles.rows, { paddingBottom: (bar ? 0 : insets.bottom) + spacing.xl }]}
      />
      {bar}
    </>
  );
}

/** What can be done with the chosen rows. It goes to both edges of a page with the usual room around it. */
export function HrListBar({ words, children }: { words: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.md }]}>
      <Text style={styles.count} accessibilityLiveRegion="polite">{words}</Text>
      {children}
    </View>
  );
}

export type HrFact = { label: string; value: string | number | null | undefined };
/**
 * One row of what is a wide table on the website: who or what it is with the one thing that matters most, and after a tap
 * every other column with its name, and the buttons.
 */
export function HrFoldedRow({ title, text, statuses, facts, open, children }: {
  title: string;
  /** The column that matters most, such as "20 days present, 1 absent". */
  text: string;
  statuses?: readonly StatusName[];
  /** The other columns, in the order of the website. */
  facts: readonly HrFact[];
  /** The page of this row. */
  open?: { label: string; onPress: () => void };
  /** More buttons. */
  children?: ReactNode;
}) {
  return (
    <HrFold title={title} summary={text} statuses={statuses}>
      {facts.map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
      {open || children ? (
        <HrButtons>
          {open ? <Button label={open.label} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${open.label}: ${title}`} onPress={open.onPress} /> : null}
          {children}
        </HrButtons>
      ) : null}
    </HrFold>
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
