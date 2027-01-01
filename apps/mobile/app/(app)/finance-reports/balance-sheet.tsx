import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BooksGate } from '@/components/BooksGate';
import { AccountsSection, BooksReport } from '@/components/BooksReport';
import { FigureRow } from '@/components/FigureRow';
import { FilterChips } from '@/components/FilterChips';
import { DayField } from '@/components/kit/Fields';
import { Section } from '@/components/kit/Parts';
import { Muted } from '@/components/ui';
import { useBalanceSheet } from '@/hooks/use-finance-reports';
import { useFiscalYearStart, useMoney } from '@/hooks/use-party-money';
import { companyToday } from '@/lib/kit/clock';
import { formatDate } from '@/lib/kit/dates';
import { fiscalYear } from '@/lib/periods';
import { combine, isBalanced, isZero } from '@/lib/report-rules';
import { colors, spacing, typography } from '@/theme';

const CHIPS = [{ value: 'today', label: 'Today' }, { value: 'date', label: 'Pick a date' }];
const NOTHING = 'Nothing here.';

/** Balance sheet: assets, liabilities and equity as of today or a picked day, by account group; "Balanced" when they agree. */
export default function BalanceSheetScreen() {
  return (
    <BooksGate>
      <BalanceSheet />
    </BooksGate>
  );
}

function BalanceSheet() {
  const fyStart = useFiscalYearStart();
  const money = useMoney();
  /** Null: today, whichever day that is by now. */
  const [picked, setPicked] = useState<string | null>(null);
  const asOf = picked ?? companyToday();
  const query = useBalanceSheet({ from: fiscalYear(asOf, fyStart).from, to: asOf });

  return (
    <BooksReport
      query={query}
      about="the balance sheet"
      head={
        <>
          <FilterChips options={CHIPS} value={picked === null ? 'today' : 'date'} onChange={(next) => setPicked(next === 'today' ? null : asOf)} />
          {picked === null ? null : <DayField label="As of" value={picked} onChange={setPicked} />}
          <Muted>{`As of ${formatDate(asOf)}`}</Muted>
        </>
      }
    >
      {(sheet) => {
        const { asset, liability, equity, provisionalProfit, totalLiabilitiesAndEquity, difference } = sheet;
        const last = (values: string[]) => combine(values, 'last');
        const agrees = isBalanced(sheet);
        return (
          <>
            <Section>
              <FigureRow label="Assets" value={money(last(asset.total))} isMain />
              <FigureRow label="Liabilities" value={money(last(liability.total))} />
              <FigureRow label="Equity" value={money(last(equity.total))} />
              {isZero(last(provisionalProfit)) ? null : <FigureRow label="Profit this year (not yet closed)" value={money(last(provisionalProfit))} />}
              <FigureRow label="Liabilities and equity" value={money(last(totalLiabilitiesAndEquity))} isMain />
              <View style={styles.status}>
                <Ionicons name={agrees ? 'checkmark-circle' : 'alert-circle'} size={18} color={agrees ? colors.success : colors.danger} />
                <Text style={[styles.statusText, !agrees && styles.wrong]}>{agrees ? 'Balanced' : `Out by ${money(Math.abs(Number(last(difference))))}. Check the books on the website.`}</Text>
              </View>
            </Section>
            <AccountsSection title="Assets" rows={asset.rows} how="last" money={money} empty={NOTHING} />
            <AccountsSection title="Liabilities" rows={liability.rows} how="last" money={money} empty={NOTHING} />
            <AccountsSection title="Equity" rows={equity.rows} how="last" money={money} empty={NOTHING} />
          </>
        );
      }}
    </BooksReport>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  statusText: { flex: 1, fontSize: typography.size.sm, fontWeight: '600', color: colors.success },
  wrong: { color: colors.danger },
});
