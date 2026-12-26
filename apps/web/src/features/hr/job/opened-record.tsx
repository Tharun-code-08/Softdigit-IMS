import { useState } from 'react';
import { NO_PROBLEM, saveProblem, type SaveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { changedMeanwhile } from './job-text';

/**
 * A window works on the record it was opened with, and sends the version of that one. When somebody else has changed it
 * since, the server refuses. The window then says who it was, and "Reload" takes in what stands there now. What is typed
 * stays. `read` gives the record of now, or null when it is not there any more. `notSaved`: for a window that sends more than one
 * request, of which some can be saved already.
 */
export function useOpenedRecord<T>(openedWith: T, fields: readonly string[], read: () => Promise<{ data?: T | null; error?: unknown }>, notSaved = 'Nothing was saved. Reload to see it.') {
  const [record, setRecord] = useState(openedWith);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [changed, setChanged] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function show(next: SaveProblem) {
    setProblem(next);
    setChanged(null);
  }

  async function reload() {
    setLoading(true);
    const { data, error } = await read();
    setLoading(false);
    if (error) return show(saveProblem(error, []));
    if (data) setRecord(data);
    show(NO_PROBLEM);
  }

  return {
    record,
    errors: problem.fields,
    show,
    /** Goes on with another record: that of the next person, or the one with what was saved. */
    restart(next: T) {
      setRecord(next);
      show(NO_PROBLEM);
    },
    /** Somebody types on. That the record has changed since still holds. */
    clear: () => setProblem(NO_PROBLEM),
    refused(err: unknown) {
      show(saveProblem(err, fields));
      setChanged(changedMeanwhile(err));
    },
    banner: changed
      ? <Banner tone="danger" title={changed} message={`${notSaved} What you typed stays.`} action={<Button look="secondary" size="small" busy={loading && 'Loading'} onClick={() => void reload()}>Reload</Button>} />
      : problem.window ? <Banner tone="danger" title={problem.window} /> : null,
  };
}
