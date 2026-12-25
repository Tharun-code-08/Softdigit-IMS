import { useEffect, useRef, useState } from 'react';
import { checkedAgain, wasChanged, type CheckedImport, type SaveImport } from '@/hooks/use-employee-import';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { FILE_KIND, importFileProblem } from './import-columns';

type AnyChecked = Pick<CheckedImport, 'checked' | 'errors'>;
type Calls<Checked, Saved> = {
  check: (file: File) => Promise<Checked>;
  save: (input: SaveImport) => Promise<Saved>;
  fetchTemplate: () => Promise<Blob>;
  /** The name of the template, without its ending. */
  templateName: string;
};

/** The steps of a page that takes in an Excel file: template, upload, the result of the check, save. */
export function useFileImport<Checked extends AnyChecked, Saved>({ check, save, fetchTemplate, templateName }: Calls<Checked, Saved>) {
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<{ checked: Checked; key: string } | null>(null);
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);

  /** A check can still run when another file is chosen: only the answer for the newest one counts. */
  const newest = useRef<File | null>(null);

  /** The button that was pressed is gone after a save, after "Import another file", and when the file has to be chosen again. The focus goes to what stands there now. */
  const done = useRef<HTMLElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const toFile = useRef(false);
  useEffect(() => {
    if (saved) done.current?.focus();
    else if (toFile.current) start.current?.querySelector('input')?.focus();
    toFile.current = !!saved;
  }, [saved, asking]);

  async function choose(chosen: File) {
    newest.current = chosen;
    setFile(chosen);
    setResult(null);
    setChanged(false);
    setProblem(importFileProblem(chosen));
    if (importFileProblem(chosen)) return;
    try {
      const checked = await check(chosen);
      if (newest.current === chosen) setResult({ checked, key: crypto.randomUUID() });
    } catch (err: unknown) {
      if (newest.current === chosen) setProblem(getApiErrorMessage(err, 'The file could not be checked. Try again.'));
    }
  }

  async function template() {
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await fetchTemplate());
      link.download = `${templateName}${FILE_KIND}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not get the template') });
    }
  }

  async function saveAll() {
    if (!file || !result) return;
    try {
      setSaved(await save({ file, checked: result.checked.checked, key: result.key }));
    } catch (err: unknown) {
      const now = checkedAgain(err) as Checked | undefined;
      if (now) { setResult({ checked: now, key: crypto.randomUUID() }); setChanged(true); toFile.current = now.errors > 0; }
      else if (await wasChanged(err, file)) { setResult(null); setProblem('The file was changed after the check. Choose it again.'); toFile.current = true; }
      else showActionError({ message: getApiErrorMessage(err, 'Nobody was saved. Try again.') });
    } finally {
      setAsking(false);
    }
  }

  const another = () => { setSaved(null); setResult(null); setFile(null); };

  return { file, problem, result, changed, asking, setAsking, saved, done, start, choose, template, saveAll, another };
}
