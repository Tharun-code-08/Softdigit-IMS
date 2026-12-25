import { useEffect, useRef, useState } from 'react';
import { checkedAgain, fetchImportTemplate, useCheckImport, useSaveImport, wasChanged, type CheckedImport, type ImportProblem, type SavedImport } from '@/hooks/use-employee-import';
import { useStaffLoginsAvailable } from '@/hooks/use-staff-logins';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Badge, Banner, Button, ButtonLink, Card, Note, Tile } from '../ui/basics';
import { Confirm, Success } from '../ui/dialogs';
import { FileField } from '../ui/FileField';
import { PageHeader, Segmented } from '../ui/page';
import { DataTable, Pagination, usePages, type Column } from '../ui/table';
import { FILE_KIND, importFileProblem, MOST_PEOPLE } from './import-columns';

const CRUMBS = [{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: 'Import' }];
type Result = { checked: CheckedImport; key: string };
const people = (count: number) => (count === 1 ? 'person' : 'people');

/** Adding new people from Excel: template, upload, problems row by row, save. */
export function ImportPage() {
  const check = useCheckImport();
  const save = useSaveImport();
  const canInvite = useStaffLoginsAvailable(true) === true;
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState<SavedImport | null>(null);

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
      const checked = await check.mutateAsync(chosen);
      if (newest.current === chosen) setResult({ checked, key: crypto.randomUUID() });
    } catch (err: unknown) {
      if (newest.current === chosen) setProblem(getApiErrorMessage(err, 'The file could not be checked. Try again.'));
    }
  }

  async function template() {
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await fetchImportTemplate());
      link.download = `new-employees${FILE_KIND}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not get the template') });
    }
  }

  async function saveAll() {
    if (!file || !result) return;
    try {
      setSaved(await save.mutateAsync({ file, checked: result.checked.checked, key: result.key }));
    } catch (err: unknown) {
      const now = checkedAgain(err);
      if (now) { setResult({ checked: now, key: crypto.randomUUID() }); setChanged(true); toFile.current = now.errors > 0; }
      else if (await wasChanged(err, file)) { setResult(null); setProblem('The file was changed after the check. Choose it again.'); toFile.current = true; }
      else showActionError({ message: getApiErrorMessage(err, 'Nobody was saved. Try again.') });
    } finally {
      setAsking(false);
    }
  }

  if (saved) {
    const numbers = saved.people === 1 ? `Employee number ${saved.firstCode}.` : `The first row has the number ${saved.firstCode}, the last one ${saved.lastCode}.`;
    return (
      <>
        <PageHeader crumbs={CRUMBS} title="Import employees" />
        <Card ref={done} tabIndex={-1} aria-label="Result" className="flex flex-col items-center gap-5 p-6">
          <Success
            title={`${saved.people} ${people(saved.people)} added`}
            body={`${numbers}${saved.departments ? ` New departments: ${saved.departments}.` : ''}${canInvite ? ' Choose them in the list to invite them to the phone app.' : ''}`}
          />
          <div className="flex flex-wrap justify-center gap-3">
            <Button look="secondary" onClick={() => { setSaved(null); setResult(null); setFile(null); }}>Import another file</Button>
            <ButtonLink to="/hr/employees">Open the list</ButtonLink>
          </div>
        </Card>
      </>
    );
  }

  const checked = result?.checked;
  return (
    <>
      <PageHeader crumbs={CRUMBS} title="Import employees" subtitle="Add many new people at once from an Excel file. People who are here already stay as they are." />
      <div ref={start} className="grid gap-5 lg:grid-cols-2">
        <Card className="flex flex-col items-start gap-3 p-5">
          <h2 className="hr-headline">1. Fill in the template</h2>
          <p className="hr-sub text-hr-muted">One row for each person, up to {MOST_PEOPLE}. The sheet “How to” explains every column. Bank accounts, pay and leave do not belong in this file.</p>
          <Button look="secondary" size="small" icon="download" className="mt-auto" onClick={() => void template()}>Download the template</Button>
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="hr-headline">2. Choose the file</h2>
          <FileField label="Excel file" helper="Only .xlsx, up to 2 MB. It is checked at once, and nothing is saved yet." accept={FILE_KIND} file={file} onChange={(chosen) => void choose(chosen)} error={problem} />
        </Card>
      </div>
      {check.isPending && !problem && <p role="status" className="hr-sub text-hr-muted">Checking every row…</p>}
      {checked && result && (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Tile title="People" value={String(checked.people)} caption="in the file" icon="people" />
            <Tile title="Errors" value={String(checked.errors)} caption={checked.errors ? 'to correct first' : 'nothing to correct'} icon="x-circle" />
            <Tile title="Warnings" value={String(checked.warnings)} caption="do not stop the import" icon="warning" />
            <Tile title="New departments" value={String(checked.newDepartments.length)} caption="added when you save" icon="plus" />
          </div>
          {changed && <Banner tone="info" title="Something changed here since the check" message="Nobody was saved. This is the new result." />}
          {checked.errors > 0
            ? <Banner tone="danger" title={`Nobody can be saved yet: ${checked.errors} ${checked.errors === 1 ? 'error' : 'errors'}`} message="Correct them in Excel, save the file, and choose it again." />
            : <Banner tone="success" title={`${checked.people} ${people(checked.people)} can be saved`} message={checked.warnings ? 'Look at the warnings first. They do not stop you.' : undefined} action={<Button size="small" onClick={() => setAsking(true)}>Save all</Button>} />}
          {checked.newDepartments.length > 0 && <Note icon="info">New departments: {checked.newDepartments.join(', ')}. If one is only misspelt, correct it in the file.</Note>}
          <Problems key={result.key} checked={checked} />
        </>
      )}
      {asking && checked && (
        <Confirm title={`Add ${checked.people} ${people(checked.people)}?`} confirmLabel="Add them" busyLabel="Adding" busy={save.isPending} onClose={() => setAsking(false)} onConfirm={() => void saveAll()}>
          <p className="hr-body">
            {checked.newDepartments.length > 0 && `${checked.newDepartments.length === 1 ? 'The department' : 'The departments'} ${checked.newDepartments.join(', ')} ${checked.newDepartments.length === 1 ? 'is' : 'are'} added too. `}
            This cannot be undone in one step. Somebody who should not be here has to be archived.
          </p>
        </Confirm>
      )}
    </>
  );
}

type Line = ImportProblem & { id: string; row: number; name: string | null };
const KINDS = ['All', 'Only errors'] as const;

/** One line for each problem, in the order of the file. */
function Problems({ checked }: { checked: CheckedImport }) {
  const [shown, setShown] = useState<(typeof KINDS)[number]>('All');
  const lines = checked.rows.flatMap((row) => row.problems.map((problem, index): Line => ({ ...problem, id: `${row.row}-${index}`, row: row.row, name: row.name })));
  const columns: Column<Line>[] = [
    { key: 'row', header: 'Row', width: 60, cell: (line) => <span className="tabular-nums">{line.row}</span> },
    { key: 'kind', header: 'Kind', width: 110, cell: (line) => <Badge status={line.kind === 'ERROR' ? 'import-error' : 'import-warning'} /> },
    { key: 'person', header: 'Employee', width: 190, cell: (line) => line.name ?? <span className="text-hr-muted">{line.row === 1 ? 'The whole file' : 'No name'}</span> },
    { key: 'column', header: 'Column', width: 190, cell: (line) => line.column ?? '' },
    { key: 'text', header: 'What to do', cell: (line) => line.text },
  ];
  const { rows, ...pager } = usePages(shown === 'All' ? lines : lines.filter((line) => line.kind === 'ERROR'), columns, shown, 25);
  if (lines.length === 0) return null;
  return (
    <>
      {checked.errors > 0 && checked.warnings > 0 && <Segmented label="Problems" value={shown} onChange={setShown} options={KINDS} />}
      <DataTable caption="Problems in the file" columns={columns} rows={rows} rowKey={(line) => line.id}>{lines.length > 25 && <Pagination pager={pager} />}</DataTable>
    </>
  );
}
