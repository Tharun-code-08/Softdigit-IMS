import { useState } from 'react';
import { useEmployeeJob, type EmployeeJob } from '@/hooks/use-employee-job';
import { NO_PROBLEM, saveProblem, type SaveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import { changedMeanwhile } from './job-text';

/**
 * A window works on the job it was opened with, and sends the version of that one. When somebody else has changed the job
 * since, the server refuses. The window then says who it was, and "Reload" takes in what stands there now. What is typed stays.
 */
export function useJobWindow(employeeId: string, openedWith: EmployeeJob, fields: readonly string[]) {
  const { refetch } = useEmployeeJob(employeeId);
  const [job, setJob] = useState(openedWith);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [changed, setChanged] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function show(next: SaveProblem) {
    setProblem(next);
    setChanged(null);
  }

  async function reload() {
    setLoading(true);
    const { data, error } = await refetch();
    setLoading(false);
    if (error) return show(saveProblem(error, []));
    if (data) setJob(data);
    show(NO_PROBLEM);
  }

  return {
    job,
    errors: problem.fields,
    show,
    /** Somebody types on. That the job has changed since still holds. */
    clear: () => setProblem(NO_PROBLEM),
    refused(err: unknown) {
      show(saveProblem(err, fields));
      setChanged(changedMeanwhile(err));
    },
    banner: changed
      ? <Banner tone="danger" title={changed} message="Nothing was saved. Reload to see it. What you typed stays." action={<Button look="secondary" size="small" busy={loading && 'Loading'} onClick={() => void reload()}>Reload</Button>} />
      : problem.window ? <Banner tone="danger" title={problem.window} /> : null,
  };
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
