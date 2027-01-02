import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HomeRows } from '@/components/home/HomeRows';
import { Locked, NotUpToDate } from '@/components/kit/Parts';
import { ListGroup } from '@/components/ListGroup';
import { StaleNotice } from '@/components/StaleNotice';
import { Muted } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import type { useDashboard } from '@/hooks/use-dashboard';
import { useIsOnline } from '@/lib/network';
import { stockRows, todayRows, type HomePlan, type StockCounts } from '@/lib/home/blocks';
import { colors, spacing } from '@/theme';

const TODAY = 'Today';
const LOADING = [0, 1, 2];

type Summary = ReturnType<typeof useDashboard>;
/** `shopName`: the one shop that the figures are of, while the lists show all of them. */
type Props = { plan: HomePlan; summary: Summary; counts: StockCounts; shopId: string; shopName?: string; /** What stands between the two. */ children: ReactNode };

/**
 * "Today" and "Stock" on the Home of Inventory, each row with the way to where the same number stands. `summary`: the one answer that has most of it, for somebody who may see reports. Where it
 * could not be read there are no rows of the stock.
 */
export function Figures({ plan, summary, counts, shopId, shopName, children }: Props) {
  const { sees } = useActionContext();
  const rows = stockRows(plan, counts, { shopId, seesLowStock: sees('low-stock') });
  return (
    <>
      {plan.summary ? <Today plan={plan} summary={summary} shopName={shopName} /> : null}
      {children}
      {plan.summary || rows.length === 0 ? null : <OfShop name={shopName} />}
      <HomeRows title="Stock" rows={rows} />
    </>
  );
}

const OfShop = ({ name }: { name?: string }) => (name ? <Muted style={styles.part}>{`The figures are of ${name}.`}</Muted> : null);

/** It also says what became of the whole answer. */
function Today({ plan, summary, shopName }: Pick<Props, 'plan' | 'summary' | 'shopName'>) {
  const { sees } = useActionContext();
  const isOnline = useIsOnline();
  const { data, refused, isError, isFetching, isOfToday, refetch } = summary;
  const readAgain = () => void refetch();
  if (refused) return <View style={styles.part}><Locked>{shopName ? `${shopName}: ${refused}` : refused}</Locked></View>;
  if (!data) return isError ? <StaleNotice message={isOnline ? 'Could not load the figures of today and of your stock.' : 'The figures of today and of your stock need a connection.'} onRetry={readAgain} /> : <Loading />;

  // An older server sends no figures of a day.
  const hasToday = data.period !== null && (plan.sales || plan.purchases);
  const today = data.period && isOfToday ? todayRows(plan, data.period, { currency: data.currency, route: sees('reports') ? '/reports/sales' : null }) : [];
  return (
    <>
      <OfShop name={shopName} />
      <NotUpToDate query={summary} />
      {!hasToday ? null : isOfToday ? <HomeRows title={TODAY} rows={today} /> : (
        <ListGroup title={TODAY}>
          <Muted style={styles.words}>{isFetching ? 'Loading today’s figures…' : isOnline ? 'Today’s figures could not be loaded.' : 'Today’s figures need a connection.'}</Muted>
        </ListGroup>
      )}
    </>
  );
}

/** Where the rows will be. */
const Loading = () => (
  <ListGroup>
    {LOADING.map((row) => <View key={row} style={styles.loading}><View style={styles.bar} /></View>)}
  </ListGroup>
);

const styles = StyleSheet.create({
  part: { marginBottom: spacing.sm },
  words: { padding: spacing.md },
  loading: { minHeight: 56, justifyContent: 'center', paddingHorizontal: spacing.md },
  bar: { height: 14, width: '60%', borderRadius: 4, backgroundColor: colors.borderLight },
});
