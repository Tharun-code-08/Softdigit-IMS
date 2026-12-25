import { fetchImportTemplate, useCheckImport, useSaveImport } from '@/hooks/use-employee-import';
import { useStaffLoginsAvailable } from '@/hooks/use-staff-logins';
import { Banner, Button, ButtonLink, Card, Note, Tile } from '../ui/basics';
import { Confirm, Success } from '../ui/dialogs';
import { FileField } from '../ui/FileField';
import { PageHeader } from '../ui/page';
import { FILE_KIND, MOST_PEOPLE } from './import-columns';
import { Problems } from './Problems';
import { useFileImport } from './use-file-import';

const CRUMBS = [{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: 'Import' }];
const people = (count: number) => (count === 1 ? 'person' : 'people');

/** Adding new people from Excel: template, upload, problems row by row, save. */
export function ImportPage() {
  const check = useCheckImport();
  const save = useSaveImport();
  const canInvite = useStaffLoginsAvailable(true) === true;
  const { file, problem, result, changed, asking, setAsking, saved, done, start, choose, template, saveAll, another } = useFileImport({
    check: check.mutateAsync, save: save.mutateAsync, fetchTemplate: fetchImportTemplate, templateName: 'new-employees',
  });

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
            <Button look="secondary" onClick={another}>Import another file</Button>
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
