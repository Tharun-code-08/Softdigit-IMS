import type { ReactNode } from 'react';
import type { ReportAbout } from '@/hooks/use-attendance-reports';
import { people } from '../payroll/payroll-format';
import { Button, EmptyState, Note } from '../ui/basics';

/** Who is not in the report, below what it says itself. */
export function ReportNotes({ about: { notStarted }, children }: { about: ReportAbout; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Note icon="info">{children}</Note>
      {notStarted > 0 && <Note icon="people">{`${people(notStarted)} ${notStarted === 1 ? 'is' : 'are'} not in this report, because attendance has not started for them in this period.`}</Note>}
    </div>
  );
}

/** Why the table is empty, when that is not good news. Null when somebody is in the report. */
export function nobodyIn({ people: count, notStarted }: ReportAbout): ReactNode {
  if (count > 0) return null;
  return notStarted > 0
    ? <EmptyState icon="clock" title="Attendance has not started" body="Nobody has a day of attendance in this period. Choose a later one, or another shop." />
    : <EmptyState icon="people" title="Nobody works here in this period" body="Choose another period or another shop." />;
}

export function NobodyFound({ search, onClear }: { search: string; onClear: () => void }) {
  return <EmptyState icon="search" title="Nobody found" body={`Nobody in this report has “${search}” in their name or number.`} action={<Button look="secondary" onClick={onClear}>Clear search</Button>} />;
}
