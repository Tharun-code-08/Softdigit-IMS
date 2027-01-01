import { useRef, useState } from 'react';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrFiles } from '@/hooks/use-hr-files';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import { checkedAgain, type CheckedFile } from '@/lib/hr/import-file';
import { formWith, pickExcelFile, UPLOAD_MS, type PickedFile } from '@/lib/hr/pick-file';
import { noAnswerText, saveEnd, saveProblem, STILL_SENDING } from '@/lib/hr/save-problem';
import { newSaveKey } from '@/lib/save-key';

const IMPORT = 'import';
const TEMPLATE = 'template';

export type HrImportOptions = {
  /** The address of a list from Excel, such as /employee-import. Below it stand template, check and save. */
  path: string;
  /** What the list is about, such as its month. It goes with every request. */
  about?: Record<string, string>;
  /** Without its ending. */
  templateName: string;
  /** With what has to be read again after people were saved. */
  sender: HrSender;
};

/**
 * The steps of a page that takes in an Excel file: the template, picking the file, the result of the check, and the save. The
 * names and numbers of the file are for this page only, and are gone with it. The website's features/hr/import/use-file-import.
 */
export function useHrImport<Checked extends CheckedFile, Saved>({ path, about, templateName, sender }: HrImportOptions) {
  const files = useHrFiles();
  const [file, setFile] = useState<PickedFile | null>(null);
  /** `key` is made once for each checked file, so that pressing the button twice saves it once. */
  const [result, setResult] = useState<{ checked: Checked; key: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState<'checking' | 'saving' | null>(null);
  const isBusy = useRef(false);

  /** Answers false when something was under way already, and nothing came of this one. */
  async function run(what: 'checking' | 'saving' | null, work: () => Promise<void>, changes: boolean): Promise<boolean> {
    if (isBusy.current) return false;
    isBusy.current = true;
    setBusy(what);
    setProblem('');
    try {
      await work();
    } catch (error) {
      const now = checkedAgain<Checked>(error);
      if (now) {
        setResult({ checked: now, key: newSaveKey() });
        setChanged(true);
      } else setProblem(changes && saveEnd(error) === 'UNKNOWN' ? noAnswerText(true) : saveProblem(error, [], changes).window);
    } finally {
      isBusy.current = false;
      setBusy(null);
    }
    return true;
  }

  return {
    file,
    /** What the check says. Nothing is saved yet. */
    checked: result?.checked ?? null,
    problem,
    /** Something changed here since the check: nobody was saved, and `checked` is the new result. */
    changed,
    saved,
    busy,
    gettingTemplate: files.making === TEMPLATE,
    template: () => files.share({ id: TEMPLATE, failed: 'Could not get the template', make: () => fetchHrFile({ path: `${path}/template`, params: about, name: `${templateName}.xlsx` }) }),
    /** Opens the files of the phone, and has the one that is picked checked at once. */
    choose: () =>
      run(null, async () => {
        const picked = await pickExcelFile();
        if (!picked) return;
        setResult(null);
        setChanged(false);
        if ('problem' in picked) {
          setFile(null);
          setProblem(picked.problem);
          return;
        }
        setFile(picked.file);
        setBusy('checking');
        const answer = await sender.send<Checked>([IMPORT], { path: `${path}/check`, body: await formWith(picked.file, about), preview: true, timeoutMs: UPLOAD_MS });
        if (answer) setResult({ checked: answer.data, key: newSaveKey() });
        else setProblem(STILL_SENDING);
      }, false),
    /** The file goes a second time, as the server keeps nothing between the check and the save. Answers as `run`. */
    save: () =>
      run('saving', async () => {
        if (!file || !result) return;
        const answer = await sender.send<Saved>([IMPORT], { path: `${path}/save`, body: await formWith(file, { ...about, checked: result.checked.checked, key: result.key }), timeoutMs: UPLOAD_MS });
        if (answer) setSaved(answer.data);
        else setProblem(STILL_SENDING);
      }, true),
    /** "Import another file". */
    another: () => {
      setSaved(null);
      setResult(null);
      setFile(null);
      setChanged(false);
      setProblem('');
    },
  };
}
