import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FigureRow } from '@/components/FigureRow';
import { HeadedList } from '@/components/kit/HeadedList';
import { Section } from '@/components/kit/Parts';
import { OwedRow } from '@/components/OwedRow';
import { Muted, Screen } from '@/components/ui';
import { ageingKeys, useBillAgeing } from '@/hooks/use-finance-reports';
import { useMoney } from '@/hooks/use-party-money';
import { useShopScope } from '@/hooks/use-shop-scope';
import { lateWords } from '@/lib/bill-ageing';
import { shopsShown } from '@/lib/stock-reports';

const NOTE = 'Worked out from unpaid bills.';

/** What customers owe, from their unpaid bills. `why` says what keeps the books' ageing back. */
export function BillAgeing({ why }: { why?: string }) {
  const money = useMoney();
  const { shops, listShopId } = useShopScope();
  const list = useBillAgeing(listShopId);
  const sums = list.first?.summary;
  const shown = shopsShown(shops, listShopId);

  return (
    <Screen style={styles.screen}>
      <HeadedList
        list={list}
        about="what customers owe"
        readAgain={ageingKeys.bills(listShopId)}
        empty={{ icon: 'checkmark-circle-outline', message: 'No customer owes you anything.' }}
        head={
          <>
            <Muted>{[why ? `${why}.` : null, NOTE, shown ? `${shown}.` : null].filter(Boolean).join(' ')}</Muted>
            {sums ? (
              <Section title="Customers owe you">
                <FigureRow label="Total" value={money(sums.outstanding)} isMain />
                <FigureRow label="Overdue" value={money(sums.overdue)} isLate={sums.overdue > 0} />
                <FigureRow label="Customers" value={String(sums.customers)} />
              </Section>
            ) : null}
          </>
        }
        renderItem={(row) => (
          <OwedRow name={row.customerName} text={lateWords(row)} amount={money(row.outstanding)} isLate={row.overdue > 0} hint="Opens the customer" onPress={() => router.push(`/customers/${row.customerId}` as Href)} />
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
