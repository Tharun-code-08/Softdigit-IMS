import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountTree } from '@/components/AccountTree';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { NotUpToDate, Section } from '@/components/kit/Parts';
import { Muted, Screen } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { usePulled } from '@/hooks/use-pulled';
import { useShopScope } from '@/hooks/use-shop-scope';
import { describeError } from '@/lib/errors';
import { buildTree, type Combine, type StatementRow } from '@/lib/report-rules';
import { shopsShown } from '@/lib/stock-reports';
import { colors, spacing } from '@/theme';

/** What a page reads of its report, as React Query answers it. */
type Reading<T> = { data: T | undefined; error: unknown; isError: boolean; isRefetchError: boolean; dataUpdatedAt: number; refetch: () => Promise<unknown> };

/** The books are those of the whole company. Somebody who works in one of its shops would take their figures for those of that shop, so the page says it. */
export function OfEveryShop() {
  const { shops, listShopId } = useShopScope();
  return listShopId ? <Muted>{shopsShown(shops, '')}</Muted> : null;
}

/** The page of a report from the books: its period on top, and the figures below. Those stay when a new reading fails. */
export function BooksReport<T>({ query, about, head, children }: {
  query: Reading<T>;
  /** The report inside a sentence: "the balance sheet". */
  about: string;
  head: ReactNode;
  children: (report: T) => ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const room = useAskAiRoom();
  const { pulled, pull } = usePulled(query.refetch);
  const { data: report } = query;
  const instead = query.isError ? <ErrorState message={`Could not load ${about}. ${describeError(query.error).message}`} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  return (
    <Screen style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl + room }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.primary} />}
      >
        {head}
        <OfEveryShop />
        {report === undefined ? instead : (
          <>
            <NotUpToDate query={query} />
            {children(report)}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

/** The accounts of one part of a report, by their groups. `how`: a flow adds up over two financial years, a position is that of the last. */
export function AccountsSection({ title, rows, how, money, empty }: { title: string; rows: StatementRow[]; how: Combine; money: (value: string) => string; empty: string }) {
  const nodes = buildTree(rows, how);
  return <Section title={title}>{nodes.length > 0 ? <AccountTree nodes={nodes} money={money} /> : <Muted>{empty}</Muted>}</Section>;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md },
});
