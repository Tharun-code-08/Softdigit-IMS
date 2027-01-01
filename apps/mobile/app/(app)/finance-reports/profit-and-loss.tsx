import { useState } from 'react';
import { BooksGate } from '@/components/BooksGate';
import { AccountsSection, BooksReport } from '@/components/BooksReport';
import { FigureRow } from '@/components/FigureRow';
import { Section } from '@/components/kit/Parts';
import { PeriodPicker } from '@/components/PeriodPicker';
import { Muted } from '@/components/ui';
import { useProfitAndLoss } from '@/hooks/use-finance-reports';
import { useFiscalYearStart, useMoney } from '@/hooks/use-party-money';
import { rangeText } from '@/lib/day-range';
import type { DateRange, PeriodKind } from '@/lib/periods';
import { combine } from '@/lib/report-rules';

const PERIODS: PeriodKind[] = ['this-month', 'this-quarter', 'this-fy', 'custom'];
const NOTHING = 'Nothing in this period.';

/** Profit and loss: income, expenses and the profit or loss of a period, by account group. Groups open to their accounts. */
export default function ProfitAndLossScreen() {
  return (
    <BooksGate>
      <ProfitAndLoss />
    </BooksGate>
  );
}

function ProfitAndLoss() {
  const fyStart = useFiscalYearStart();
  const money = useMoney();
  const [range, setRange] = useState<DateRange | null>(null);
  const query = useProfitAndLoss(range);

  return (
    <BooksReport
      query={query}
      about="profit and loss"
      head={
        <>
          <PeriodPicker kinds={PERIODS} initial="this-month" fyStartMonth={fyStart} onChange={(next) => setRange(next)} />
          {range ? <Muted>{rangeText(range) ?? ''}</Muted> : null}
        </>
      }
    >
      {({ income, expense, netProfit }) => {
        const profit = Number(combine(netProfit));
        return (
          <>
            <Section>
              <FigureRow label="Income" value={money(combine(income.total))} />
              <FigureRow label="Expenses" value={money(combine(expense.total))} />
              <FigureRow label={profit < 0 ? 'Loss' : 'Profit'} value={money(Math.abs(profit))} isMain isLate={profit < 0} />
            </Section>
            <AccountsSection title="Income" rows={income.rows} how="sum" money={money} empty={NOTHING} />
            <AccountsSection title="Expenses" rows={expense.rows} how="sum" money={money} empty={NOTHING} />
          </>
        );
      }}
    </BooksReport>
  );
}
