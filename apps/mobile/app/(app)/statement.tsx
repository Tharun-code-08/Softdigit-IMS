import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HandOver } from '@/components/kit/HandOver';
import { HeadedList } from '@/components/kit/HeadedList';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section, Words } from '@/components/kit/Parts';
import { PeriodPicker } from '@/components/PeriodPicker';
import { ShopChips } from '@/components/ShopChips';
import { Button, Muted, Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useOpenPayment } from '@/hooks/use-open-payment';
import { usePaper } from '@/hooks/use-paper';
import { useAccountingAccess, useFiscalYearStart, useMoney, useStatement } from '@/hooks/use-party-money';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useWholeList } from '@/hooks/use-whole-list';
import { formatDate } from '@/lib/format';
import { balanceText, entryRoute, kindLabel, paymentIn, statementFileName, statementPdfUrl, statementShop, type PartyType, type StatementEntry } from '@/lib/party-money';
import type { DateRange } from '@/lib/periods';
import { homeShop } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

/** An entry, with its place in the statement: one record can stand there twice, such as a bill and the TDS of it. */
type Row = StatementEntry & { at: number };

/**
 * A customer's or supplier's statement: opening balance, every entry with its running balance, and the closing balance, for a period.
 * An entry opens its record. A supplier's statement is for one shop: the one the person works in, or another one of theirs.
 */
export default function StatementScreen() {
  const params = useLocalSearchParams<{ type?: string; id?: string; name?: string }>();
  const type: PartyType = params.type === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';
  const id = params.id ?? '';
  const name = params.name ?? (type === 'CUSTOMER' ? 'Customer' : 'Supplier');
  const user = useAuthStore((s) => s.user);
  const fyStart = useFiscalYearStart();
  const access = useAccountingAccess();
  const now = useActionContext();
  const money = useMoney();
  const [range, setRange] = useState<DateRange | null>(null);
  const [picked, setPicked] = useState('');
  const [isHandingOver, setHandingOver] = useState(false);
  const { shops, shopId } = useShopScope();
  const shop = statementShop(type, picked || shopId, homeShop(user, shops));
  const query = useStatement(type, id, range, { id: shop.shopId, ready: shop.isReady });
  const { data: statement } = query;
  const side = type === 'CUSTOMER' ? 'customer' : 'supplier';
  const payment = useOpenPayment(side);
  const opensPayments = now.sees(side === 'customer' ? 'payments' : 'supplier-payments');

  const list = useWholeList<Row>(query, (statement?.entries ?? []).map((entry, at) => ({ ...entry, at })), ({ at }) => String(at));
  const url = range && statement && access.statementPdf && shop.hasPdf ? statementPdfUrl(type, id, range) : null;
  const paper = range && url ? { url, filename: statementFileName(name, range), version: String(query.dataUpdatedAt) } : null;
  const pdf = usePaper(paper);

  function renderEntry(entry: Row) {
    const { type: kind, reference, date, description, debit, credit, balance } = entry;
    const label = kindLabel(kind);
    const title = `${label} · ${reference}`;
    const about = [formatDate(date), description && description !== label ? description : null].filter(Boolean).join(' · ');
    const amounts = [debit ? `Debit ${money(debit)}` : null, credit ? `Credit ${money(credit)}` : null, `Balance ${money(balance)}`].filter(Boolean).join(' · ');
    const page = entryRoute(type, entry);
    // The pages have the names of their links: '/credit-notes/<id>'.
    const route = page && now.sees(page.split('/')[1]) ? page : null;
    const paymentId = opensPayments ? paymentIn(entry) : null;
    if (!route && !paymentId) {
      return (
        <Section>
          <Words tone="strong">{title}</Words>
          <Words tone="muted">{about}</Words>
          <Words>{amounts}</Words>
        </Section>
      );
    }
    return (
      <OpenCard title={title} about={paymentId !== null && payment.opening === paymentId ? 'Opening…' : about} hint="Opens the record" onPress={() => (route ? router.push(route as Href) : void payment.open(paymentId ?? ''))}>
        <Words>{amounts}</Words>
      </OpenCard>
    );
  }

  return (
    <Screen style={styles.screen}>
      <HeadedList
        list={shop.isReady ? list : { ...list, view: 'empty' }}
        about="the statement"
        readAgain={['statement', type, id]}
        empty={shop.isReady ? { icon: 'document-text-outline', message: 'Nothing in this period.' } : { icon: 'storefront-outline', message: shops.length > 0 ? 'Choose the shop this statement is for.' : 'No shop to show this statement for.' }}
        renderItem={renderEntry}
        head={
          <>
            <Text style={styles.title} accessibilityRole="header">{name}</Text>
            <PeriodPicker kinds={['this-month', 'last-month', 'this-fy', 'custom']} initial="this-fy" fyStartMonth={fyStart} onChange={(next) => setRange(next)} />
            {shop.asks && shops.length > 1 ? <ShopChips shops={shops} value={shop.shopId ?? ''} onChange={setPicked} /> : null}
            {range ? <Muted>{`${formatDate(range.from)} – ${formatDate(range.to)}`}</Muted> : null}
            {statement ? (
              <Section>
                <DetailField label="Opening balance" value={money(statement.openingBalance)} />
                <DetailField label="Closing balance" value={money(Math.abs(statement.closingBalance))} />
                <Words tone="muted">{balanceText(type, statement.closingBalance)}</Words>
              </Section>
            ) : null}
            {paper ? <Button label="Send or print" icon="share-outline" variant="secondary" onPress={() => setHandingOver(true)} /> : null}
            {statement && access.statementPdf && !shop.hasPdf ? <Muted>It can be shared or printed for your home shop only.</Muted> : null}
          </>
        }
      />
      {isHandingOver && paper ? <HandOver title={`Statement of ${name}`} to={{ paper }} pdf={pdf} onClose={() => setHandingOver(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
});
