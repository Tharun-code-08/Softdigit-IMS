import { useEmployeeJob, type EmployeeJob } from '@/hooks/use-employee-job';
import { HrIcon } from '../ui/icons';
import { useOpenedRecord } from './opened-record';

/** A window on the job of one person. */
export function useJobWindow(employeeId: string, openedWith: EmployeeJob, fields: readonly string[]) {
  const { refetch } = useEmployeeJob(employeeId);
  const { record: job, ...window } = useOpenedRecord(openedWith, fields, refetch);
  return { job, ...window };
}

/** Read out when it changes. For that its frame has to stand in the window before there is anything in it. */
export function WhatHappens({ effects }: { effects: string[] }) {
  return (
    <div aria-live="polite" className="empty:-mt-4">
      {effects.length > 0 && (
        <section aria-label="What happens" className="rounded-hr-control bg-hr-subtle px-4 py-3">
          <h3 className="hr-sub-strong">What happens</h3>
          <ul className="hr-sub mt-2 flex flex-col gap-2">
            {effects.map((text) => <li key={text} className="flex items-start gap-2"><HrIcon name="chevron" size={16} className="mt-0.5 shrink-0 text-hr-muted" /><span className="min-w-0 break-words">{text}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
