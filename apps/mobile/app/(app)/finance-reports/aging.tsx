import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { BillAgeing } from '@/components/BillAgeing';
import { BooksGate } from '@/components/BooksGate';
import { OfEveryShop } from '@/components/BooksReport';
import { FigureRow } from '@/components/FigureRow';
import { FilterChips } from '@/components/FilterChips';
import { HeadedList } from '@/components/kit/HeadedList';
import { Section } from '@/components/kit/Parts';
import { OwedRow } from '@/components/OwedRow';
import { Muted, Screen } from '@/components/ui';
import { useBooks } from '@/hooks/use-books';
import { ageingKeys, useAging } from '@/hooks/use-finance-reports';
import { useListAddress } from '@/hooks/use-list-address';
import { useAccountingAccess, useMoney } from '@/hooks/use-party-money';
import { useWholeList } from '@/hooks/use-whole-list';
import { usesBillAgeing } from '@/lib/books-state';
import { formatDate } from '@/lib/format';
import { agingPartyRoute, bucketLabel, isZero, oldestBucket, type AgingRow } from '@/lib/report-rules';

const SIDES = ['RECEIVABLE', 'PAYABLE'] as const;
const CHIPS = [{ value: 'RECEIVABLE', label: 'Customers' }, { value: 'PAYABLE', label: 'Suppliers' }];

/**
 * Ageing: what customers owe or what you owe, by how late it is, from the server's report. Each row opens the page of that customer or
 * supplier. While the books cannot give it (a trial, books not set up), what customers owe is shown from their unpaid bills.
 */
export default function AgingScreen() {
  const { state } = useBooks();
  const canSeeReports = useAccountingAccess().statements;
  if (usesBillAgeing(state, canSeeReports)) return <BillAgeing why={'title' in state ? state.title : undefined} />;
  return (
    <BooksGate>
      <BooksAgeing />
    </BooksGate>
  );
}

function BooksAgeing() {
  const { asked, change } = useListAddress({ side: SIDES }, ['side']);
  const side = asked.side ?? 'RECEIVABLE';
  const isCustomers = side === 'RECEIVABLE';
  const query = useAging(side);
  const money = useMoney();
  const report = query.data;
  const list = useWholeList<AgingRow>(query, report?.rows ?? [], ({ partyId }) => partyId);

  return (
    <Screen style={styles.screen}>
      <HeadedList
        key={side}
        list={list}
        about="the ageing"
        readAgain={ageingKeys.books(side)}
        empty={{ icon: 'checkmark-circle-outline', message: isCustomers ? 'No customer owes you anything.' : 'You owe no supplier anything.' }}
        head={
          <>
            <FilterChips options={CHIPS} value={side} onChange={(next) => change({ side: next })} />
            <OfEveryShop />
            {report ? (
              <Section title={isCustomers ? 'Customers owe you' : 'You owe suppliers'}>
                <FigureRow label="Total" value={money(report.totals.net)} isMain />
                {report.columns.map((column, index) => (
                  <FigureRow key={column} label={bucketLabel(column)} value={money(report.totals.buckets[index] ?? '0')} isLate={index > 0 && column !== 'Not due' && !isZero(report.totals.buckets[index])} />
                ))}
                {!isZero(report.totals.unallocated) ? <FigureRow label="Payments not yet matched" value={money(report.totals.unallocated)} /> : null}
                {report.asOf ? <Muted>{`As of ${formatDate(report.asOf)}`}</Muted> : null}
              </Section>
            ) : null}
          </>
        }
        renderItem={({ partyId, partyName, buckets, net }) => {
          const oldest = oldestBucket(report?.columns ?? [], buckets);
          return (
            <OwedRow
              name={partyName}
              text={oldest ? `Oldest: ${bucketLabel(oldest)}` : 'Not due yet'}
              amount={money(net)}
              isLate={oldest !== null}
              hint={isCustomers ? 'Opens the customer' : 'Opens the supplier'}
              onPress={() => {
                const route = agingPartyRoute(side, partyId);
                if (route) router.push(route as Href);
              }}
            />
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
