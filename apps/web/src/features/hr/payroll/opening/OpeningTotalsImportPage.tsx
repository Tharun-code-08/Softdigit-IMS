import { useCheckTotals, fetchTotalsTemplate, useSaveTotals } from '@/hooks/use-opening-totals';
import { usePaySetup, type PaySetup } from '@/hooks/use-pay-setup';
import { formatMonth } from '../../data/dates';
import { FILE_KIND, MOST_PEOPLE } from '../../import/import-columns';
import { Problems } from '../../import/Problems';
import { useFileImport } from '../../import/use-file-import';
import { Banner, Button, ButtonLink, Card, EmptyState, Tile } from '../../ui/basics';
import { Confirm, Success } from '../../ui/dialogs';
import { FileField } from '../../ui/FileField';
import { Loaded, PageHeader } from '../../ui/page';
import { people } from '../payroll-format';
import { useAskedMonth } from '../use-asked-month';
import { openingPath } from './totals-form';

const CRUMBS = [{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Opening totals', to: '/hr/payroll/opening' }, { label: 'Import' }];
const TITLE = 'Import opening totals';

/** The opening totals of many people from Excel: template, upload, problems row by row, save. */
export function OpeningTotalsImportPage() {
  const setup = usePaySetup();
  return (
    <Loaded query={setup}>
      {(data) => (data
        ? <Import setup={data} />
        : <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you bring in here what each person was paid before it." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />)}
    </Loaded>
  );
}

function Import({ setup: { firstMonth, month: suggested } }: { setup: PaySetup }) {
  const { asked } = useAskedMonth(firstMonth);
  const month = firstMonth ?? (asked || suggested);
  const back = openingPath(asked);
  const check = useCheckTotals(month);
  const save = useSaveTotals(month);
  const { file, problem, result, changed, asking, setAsking, saved, done, start, choose, template, saveAll, another } = useFileImport({
    check: check.mutateAsync, save: save.mutateAsync, fetchTemplate: () => fetchTotalsTemplate(month), templateName: `opening-totals-${month}`,
  });

  if (saved) {
    return (
      <>
        <PageHeader crumbs={CRUMBS} title={TITLE} />
        <Card ref={done} tabIndex={-1} aria-label="Result" className="flex flex-col items-center gap-5 p-6">
          <Success title={`Opening totals of ${people(saved.people)} saved`} body={saved.changed ? `${people(saved.changed)} had none before, or other amounts.` : 'Every amount was here already, so nothing changed.'} />
          <div className="flex flex-wrap justify-center gap-3">
            <Button look="secondary" onClick={another}>Import another file</Button>
            <ButtonLink to={back}>Open the opening totals</ButtonLink>
          </div>
        </Card>
      </>
    );
  }

  const checked = result?.checked;
  return (
    <>
      <PageHeader crumbs={CRUMBS} title={TITLE} subtitle={`What each person was paid before ${formatMonth(month)}, the first month of the new payroll.`} />
      <div ref={start} className="grid gap-5 lg:grid-cols-2">
        <Card className="flex flex-col items-start gap-3 p-5">
          <h2 className="hr-headline">1. Fill in the template</h2>
          <p className="hr-sub text-hr-muted">It has a row for each person who works here in {formatMonth(month)} and did before, without amounts that are saved here. Its second sheet says what belongs in each column. Your own row is missing unless you are the Owner. One file can hold at most {MOST_PEOPLE} people.</p>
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
            <Tile title="New amounts" value={String(checked.changed)} caption="people with none before, or others" icon="edit" />
            <Tile title="Errors" value={String(checked.errors)} caption={checked.errors ? 'to correct first' : 'nothing to correct'} icon="x-circle" />
            <Tile title="Warnings" value={String(checked.warnings)} caption="do not stop the import" icon="warning" />
          </div>
          {changed && <Banner tone="info" title="Something changed here since the check" message="Nothing was saved. This is the new result." />}
          {checked.errors > 0
            ? <Banner tone="danger" title={`Nothing can be saved yet: ${checked.errors} ${checked.errors === 1 ? 'error' : 'errors'}`} message="Correct them in Excel, save the file, and choose it again." />
            : <Banner tone="success" title={`The opening totals of ${people(checked.people)} can be saved`} message={checked.warnings ? 'Look at the warnings first. They do not stop you.' : undefined} action={<Button size="small" onClick={() => setAsking(true)}>Save all</Button>} />}
          <Problems key={result.key} checked={checked} />
        </>
      )}
      {asking && checked && (
        <Confirm title={`Save the opening totals of ${people(checked.people)}?`} confirmLabel="Save them" busyLabel="Saving" busy={save.isPending} onClose={() => setAsking(false)} onConfirm={() => void saveAll()}>
          <p className="hr-body">People and amounts that are here already are corrected, not added. An empty cell leaves what is saved.</p>
        </Confirm>
      )}
    </>
  );
}
