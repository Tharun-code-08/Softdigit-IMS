import { useState } from 'react';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { FilterChips } from '@/components/FilterChips';
import { Muted } from '@/components/ui';
import type { ReportDays } from '@/hooks/use-report-days';
import { DAYS_WORDS, MOST_DAYS, shownDaysText, type DaysKind } from '@/lib/report-days';

const DATES = 'dates';

/** The days of a report: one of `kinds`, or any dates. */
export function DaysChips({ kinds, of: { days, choose } }: { kinds: readonly DaysKind[]; of: ReportDays }) {
  const [isPicking, setPicking] = useState(false);
  const options: { value: string; label: string }[] = [...kinds.map((kind) => ({ value: kind, label: DAYS_WORDS[kind] })), { value: DATES, label: days.kind ? 'Custom dates' : shownDaysText(days) }];
  return (
    <>
      <FilterChips
        options={options}
        value={days.kind ?? DATES}
        onChange={(value) => {
          const kind = kinds.find((one) => one === value);
          if (kind) choose({ days: kind });
          else setPicking(true);
        }}
        keepsChosenInView
      />
      {days.isCut ? <Muted>{`A report adds up ${MOST_DAYS} days at most, so these are the latest.`}</Muted> : null}
      {isPicking ? <DaysFilterSheet title="Choose the days" range={days} onShow={({ from, to }) => choose({ from, to })} onClose={() => setPicking(false)} /> : null}
    </>
  );
}
