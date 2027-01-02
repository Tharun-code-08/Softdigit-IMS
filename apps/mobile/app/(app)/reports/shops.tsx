import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { DaysChips } from '@/components/reports/DaysChips';
import { Screen } from '@/components/ui';
import { Unavailable } from '@/components/Unavailable';
import { useActionContext } from '@/hooks/use-actions';
import { useMoney } from '@/hooks/use-party-money';
import { usePlanHas } from '@/hooks/use-plan';
import { useReportDays } from '@/hooks/use-report-days';
import { useShopSales } from '@/hooks/use-reports';
import { countText } from '@/lib/accounting-home';
import { formatMoney } from '@/lib/format';
import { ordersText } from '@/lib/home/blocks';
import type { DaysKind } from '@/lib/report-days';

const KINDS: readonly DaysKind[] = ['this-month', 'last-month', 'last-30-days', 'last-7-days', 'today'];

/** Reports › Compare shops: what each shop has sold and ordered in the days chosen, the most sales first. */
export default function ShopsReportScreen() {
  const isOpen = usePlanHas('enterprise_reports');
  return <PermissionGate permission="report:view">{isOpen ? <ShopsReport /> : <Unavailable message="This report is not available here." />}</PermissionGate>;
}

function ShopsReport() {
  const { sees } = useActionContext();
  const money = useMoney();
  const asked = useReportDays('this-month');
  const { from, to } = asked.days;
  const list = useShopSales(asked.days, true);
  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="the sales of the shops"
        part={`${from}${to}`}
        empty={{ icon: 'storefront-outline', title: 'No sales', message: 'No shop has sold or ordered anything in these days.' }}
        renderItem={({ shopId, shopName, currency, bills, sales, returned, tax, averageBill, purchases, orders }) => {
          // Nobody knows the currency of this credit, and it stands with no sale.
          if (currency === null) return <FoldedRow title={shopName} text={`${money(returned)} credited without a bill`} facts={[{ label: 'Returned', value: money(returned) }]} />;
          const inCurrency = (amount: number) => formatMoney(amount, currency);
          return (
            <FoldedRow
              title={shopName}
              text={`${inCurrency(sales)}, ${countText(bills, 'bill')}`}
              facts={[
                { label: 'Average bill', value: inCurrency(averageBill) },
                { label: 'Returned', value: inCurrency(returned) },
                { label: 'Tax', value: inCurrency(tax) },
                ...(sees('purchase-orders') ? [{ label: 'Purchases', value: `${inCurrency(purchases)}, ${ordersText({ orders })}` }] : []),
              ]}
              open={sees('invoices') ? { label: 'See the bills', onPress: () => router.push(`/invoices?from=${from}&to=${to}&shop=${shopId}` as Href) } : undefined}
            />
          );
        }}
      >
        <DaysChips kinds={KINDS} of={asked} />
      </ListPage>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
