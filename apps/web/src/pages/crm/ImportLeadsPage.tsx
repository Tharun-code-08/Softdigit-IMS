import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { FormErrorBanner, KpiCard, PageHeader, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { FilePicker } from '@/components/shared/file-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Check, Download } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCrmAccess } from '@/features/crm/access';
import { Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useCheckImport, useImports, useReadFile, useSaveImport, useSetup, useShopPeople, useTakeBackImport } from '@/features/crm/hooks';
import { TARGETS, columnsProblem, moveColumn, repairCsv, willBeAdded } from '@/features/crm/import-words';
import type { ColumnMap, ImportBatch, ImportCheck, ImportChoices, ImportResult, ImportTarget, ReadFile } from '@/features/crm/types';
import { whenText } from '@/features/crm/when';
import { count } from '@/features/crm/words';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { downloadCsv } from '@/lib/csv';

const STEPS = ['Upload', 'Match columns', 'Check', 'Import', 'Done'] as const;
const LEFT_OUT = '-';
/** "One person": the person is chosen next to it. */
const ONE = 'one';

type Chosen = Omit<ImportChoices, 'agreed'> & { agreed: ImportChoices['agreed'] | ''; person: string };

function useTakeBack() {
  const takeBack = useTakeBackImport();
  const { confirm, confirmDialog } = useConfirm();
  const ask = async (batch: Pick<ImportBatch, 'id' | 'fileName'>): Promise<boolean> => {
    if (!(await confirm({ title: `Take back ${batch.fileName}?`, description: 'The leads of this import are removed. Leads that staff have already worked on stay.', confirmLabel: 'Take back', variant: 'destructive' }))) return false;
    try {
      const { removed, kept } = await takeBack.mutateAsync(batch.id);
      toast.success(`${count(removed, 'lead')} removed${kept > 0 ? `, ${kept} kept because staff worked on them` : ''}`);
      return true;
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not take the import back'));
      return false;
    }
  };
  return { ask, busy: takeBack.isPending ? takeBack.variables : null, confirmDialog };
}

export function ImportLeadsPage() {
  const off = useSetup().data?.document.features.import === false;
  if (!off) return <ImportLeads />;
  return <AppLayout><PageHeader title="Import leads" /><SwitchedOff what="Importing leads" /></AppLayout>;
}

function ImportLeads() {
  const id = useId();
  const access = useCrmAccess();
  const setup = useSetup();
  const read = useReadFile();
  const check = useCheckImport();
  const save = useSaveImport();
  const takeBack = useTakeBack();

  const [step, setStep] = useState(1);
  const [problem, setProblem] = useState('');
  const [file, setFile] = useState<{ file: File; read: ReadFile; key: string } | null>(null);
  const [columns, setColumns] = useState<ColumnMap>([]);
  const [chosen, setChosen] = useState<Chosen>({ shopId: access.homeShopId ?? '', sourceKey: '', owner: 'rule', person: '', agreed: '', proof: '', known: 'add' });
  const [checked, setChecked] = useState<ImportCheck | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [takenBack, setTakenBack] = useState(false);

  const people = useShopPeople(chosen.shopId ? [chosen.shopId] : [], chosen.owner === ONE);
  const sources = (setup.data?.document.sources ?? []).filter((one) => one.active);
  const set = (change: Partial<Chosen>) => setChosen((now) => ({ ...now, ...change }));
  const shopName = access.shops.find((one) => one.id === chosen.shopId)?.name ?? 'the shop';
  const busy = read.isPending || check.isPending || save.isPending;

  const chooseFile = async (next: File | undefined) => {
    if (!next) return;
    setProblem('');
    try {
      const answer = await read.mutateAsync(next);
      // One key per file: sending it again after a lost answer gives the import that was made, not a second one.
      setFile({ file: next, read: answer, key: crypto.randomUUID() });
      setColumns(answer.columns);
      setChecked(null);
    } catch (error) {
      setFile(null);
      setProblem(getApiErrorMessage(error, 'Could not read this file'));
    }
  };

  const firstProblem = () =>
    !file ? 'Choose an Excel or CSV file'
      : !chosen.shopId ? 'Choose the shop'
        : !chosen.sourceKey ? 'Choose where the list comes from'
          : chosen.owner === ONE && !chosen.person ? 'Choose the person who gets the leads'
            : !chosen.agreed ? 'Say whether these people agreed to be contacted'
              : chosen.agreed !== 'unknown' && !chosen.proof.trim() ? 'Say how they agreed' : null;

  const next = async () => {
    const wrong = step === 1 ? firstProblem() : step === 2 ? columnsProblem(columns) : step === 3 && checked && willBeAdded(checked, chosen.known) === 0 ? 'No row can be imported. Repair the file, or add the known people as new enquiries.' : null;
    setProblem(wrong ?? '');
    if (wrong || !file) return;
    try {
      if (step === 2) setChecked(await check.mutateAsync({ file: file.file, columns, shopId: chosen.shopId }));
      if (step === 4) {
        const { person, agreed, owner, ...rest } = chosen;
        setResult(await save.mutateAsync({ ...rest, agreed: agreed || 'unknown', owner: owner === ONE ? person : owner, file: file.file, columns, key: file.key }));
        setTakenBack(false);
      }
      setStep(step + 1);
    } catch (error) {
      setProblem(getApiErrorMessage(error, step === 2 ? 'Could not check the file' : 'Could not import the leads'));
    }
  };
  const back = () => { setProblem(''); setStep(step - 1); };
  const startAgain = () => { setFile(null); setChecked(null); setResult(null); setProblem(''); setStep(1); };
  const repair = () => { if (checked) downloadCsv('leads-to-repair.csv', repairCsv(checked.problems)); };
  const adds = checked ? willBeAdded(checked, chosen.known) : 0;

  return (
    <AppLayout>
      <PageHeader title="Import leads" description="From Excel or CSV. Nothing is saved until you have seen the check and confirmed." />
      <ol className="mb-4 flex gap-2 overflow-x-auto pb-1" aria-label="Steps">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i + 1 === step ? 'step' : undefined} className={cn('flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm', i + 1 === step ? 'border-primary bg-accent font-medium text-primary' : 'border-border text-muted-foreground')}>
            <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-xs">{i + 1 < step ? <Check className="h-3 w-3" /> : i + 1}</span>{name}
          </li>
        ))}
      </ol>

      <Card className="mb-6 p-4">
        {step === 1 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm sm:col-span-2">
              {file ? <p className="mb-3"><strong className="wrap-anywhere">{file.read.fileName}</strong><span className="block text-muted-foreground">{count(file.read.rows, 'row')}, {count(file.read.headers.length, 'column')}</span></p> : <p className="mb-3 text-muted-foreground">One row per person, with headings in the first row. Up to 2,000 rows and 5 MB.</p>}
              <FilePicker label="List of leads" accept=".xlsx,.xls,.csv" chosen={read.isPending ? 'Reading…' : file ? 'Choose another file to replace it' : null} onFiles={([one]) => void chooseFile(one)} />
            </div>
            <Field id={`${id}-shop`} label="Which shop are they for?"><ChoiceSelect id={`${id}-shop`} value={chosen.shopId} onValueChange={(shopId) => set({ shopId, person: '' })} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></Field>
            <Field id={`${id}-source`} label="Where does the list come from?"><ChoiceSelect id={`${id}-source`} value={chosen.sourceKey} onValueChange={(sourceKey) => set({ sourceKey })} options={sources.map((one) => ({ value: one.key, label: one.name }))} /></Field>
            <Field id={`${id}-owner`} label="Who gets the leads?">
              <ChoiceSelect id={`${id}-owner`} value={chosen.owner} onValueChange={(owner) => set({ owner })} options={[{ value: 'rule', label: "By the shop's rule" }, { value: ONE, label: 'One person' }, { value: 'none', label: 'Nobody yet' }]} />
              {chosen.owner === ONE ? <ChoiceSelect aria-label="Person who gets the leads" className="mt-2" disabled={people.loading} value={chosen.person} onValueChange={(person) => set({ person })} options={people.people.map((one) => ({ value: one.id, label: one.name }))} /> : null}
            </Field>
            <Field id={`${id}-agreed`} label="Did these people agree to be contacted?" hint="With “I do not know”, staff see a warning before they call.">
              <ChoiceSelect id={`${id}-agreed`} value={chosen.agreed} onValueChange={(agreed) => set({ agreed: agreed as Chosen['agreed'] })} options={[{ value: 'enquiry', label: 'Yes, for this enquiry' }, { value: 'promotion', label: 'Yes, also for offers' }, { value: 'unknown', label: 'I do not know' }]} />
            </Field>
            {chosen.agreed && chosen.agreed !== 'unknown' ? (
              <Field id={`${id}-proof`} label="How did they agree?" hint="Kept as proof with every lead of this list." wide>
                <Input id={`${id}-proof`} value={chosen.proof} maxLength={500} placeholder="Example: signed the visitor form at our stand, 12 to 14 December" onChange={(e) => set({ proof: e.target.value })} />
              </Field>
            ) : null}
          </div>
        ) : null}

        {step === 2 && file ? (
          <Table>
            <TableHeader><TableRow><TableHead>Your column</TableHead><TableHead>First row</TableHead><TableHead>Goes to</TableHead></TableRow></TableHeader>
            <TableBody>
              {file.read.headers.map((header, i) => {
                const name = header || `Column ${i + 1}`;
                return (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{name}</TableCell>
                    <TableCell className="max-w-72 truncate text-muted-foreground">{file.read.firstRow[i] || '–'}</TableCell>
                    <TableCell><ChoiceSelect aria-label={`Goes to, for ${name}`} className="min-w-44" value={columns[i] ?? LEFT_OUT} onValueChange={(to) => setColumns(moveColumn(columns, i, to === LEFT_OUT ? null : (to as ImportTarget)))} options={[{ value: LEFT_OUT, label: 'Do not import' }, ...TARGETS]} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : null}

        {step === 3 && checked ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <KpiCard label="Rows" value={checked.rows} accent="" icon={null} />
              <KpiCard label="New leads" value={checked.fresh} accent="" icon={null} />
              <KpiCard label="Already known" value={checked.known} accent="" icon={null} />
              <KpiCard label="With errors" value={<span className={checked.errors > 0 ? 'text-destructive' : undefined}>{checked.errors}</span>} accent="" icon={null} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={`${id}-known`} label="People already known in this shop">
                <ChoiceSelect id={`${id}-known`} value={chosen.known} onValueChange={(known) => set({ known: known as Chosen['known'] })} options={[{ value: 'add', label: 'Add as a new enquiry of the same person' }, { value: 'skip', label: 'Skip them' }]} />
              </Field>
              {checked.errors > 0 ? (
                <div className="space-y-1.5 text-sm"><p className="font-medium">Rows with errors</p><p className="text-muted-foreground">They are skipped. Repair them in the file and import that file later.</p><Button type="button" variant="outline" size="sm" onClick={repair}><Download aria-hidden="true" /> Download the {count(checked.errors, 'row')}</Button></div>
              ) : null}
            </div>
            <Table>
              <TableHeader><TableRow><TableHead>Row</TableHead><TableHead data-mobile-cell="title">Name</TableHead><TableHead>Phone</TableHead><TableHead>Needs</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
              <TableBody>
                {checked.sample.map((row) => (
                  <TableRow key={row.row}>
                    <TableCell>{row.row}</TableCell><TableCell>{row.name || '–'}</TableCell><TableCell>{row.phone ?? '–'}</TableCell><TableCell className="max-w-72"><span className="line-clamp-2">{row.need || '–'}</span></TableCell>
                    <TableCell>{row.problem ? <Badge variant="destructive">{row.problem}</Badge> : row.known ? <Badge variant="warning">{chosen.known === 'add' ? 'Known: new enquiry' : 'Known: skipped'}</Badge> : <Badge variant="success">New</Badge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {checked.rows > checked.sample.length ? <p className="text-xs text-muted-foreground">The first {checked.sample.length} rows are shown. All {checked.rows} were checked.</p> : null}
          </div>
        ) : null}

        {step === 4 && checked ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">Import {count(adds, 'lead')} into {shopName}?</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {count(checked.fresh, 'new lead')}{checked.known > 0 ? (chosen.known === 'add' ? ` and ${count(checked.known, 'new enquiry', 'new enquiries')} of known people` : `; ${count(checked.known, 'known person', 'known people')} left out`) : ''}.
                {checked.errors > 0 ? ` ${count(checked.errors, 'row')} with errors ${checked.errors === 1 ? 'is' : 'are'} skipped.` : ''}
              </p>
            </div>
            <ul className="space-y-2 text-sm">
              {[
                `Every lead starts as ${setup.data?.document.statuses.find((one) => one.key === 'new')?.name ?? 'New'}, with the source ${sources.find((one) => one.key === chosen.sourceKey)?.name ?? ''}`,
                chosen.owner === 'rule' ? "Given to staff by the shop's rule" : chosen.owner === 'none' ? 'Nobody gets them yet. They wait under Unassigned' : `Given to ${people.people.find((one) => one.id === chosen.person)?.name ?? 'one person'}`,
                'No message is sent to any of these people',
                'You can take the import back, except leads that staff have already worked on',
              ].map((line) => <li key={line} className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />{line}</li>)}
            </ul>
          </div>
        ) : null}

        {step === 5 && result ? (
          <div className="space-y-4">
            <div>
              <Badge variant={takenBack ? 'secondary' : 'success'}>{takenBack ? 'Taken back' : 'Done'}</Badge>
              <h2 className="mt-2 text-base font-semibold">{count(result.added, 'lead')} added</h2>
              {result.owners.length > 0 ? <p className="mt-1 text-sm text-muted-foreground">{result.owners.map((one) => `${one.name} has ${one.leads}`).join(', ')}. {result.owners.some((one) => one.id !== access.userId) ? 'Each colleague got one notification.' : ''}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild><Link to="/crm/leads">See the leads</Link></Button>
              {checked && checked.errors > 0 ? <Button type="button" variant="outline" onClick={repair}><Download aria-hidden="true" /> Download the {checked.errors} skipped {checked.errors === 1 ? 'row' : 'rows'}</Button> : null}
              {takenBack ? null : <Button type="button" variant="outline" loading={takeBack.busy === result.id} onClick={() => void takeBack.ask(result).then((done) => { if (done) setTakenBack(true); })}>Take back this import</Button>}
              <Button type="button" variant="ghost" onClick={startAgain}>Import another list</Button>
            </div>
          </div>
        ) : null}

        <FormErrorBanner message={problem} className="mt-4" />
        {step < 5 ? (
          <div className="mt-5 flex justify-end gap-2 border-t border-border pt-4">
            {step > 1 ? <Button type="button" variant="outline" disabled={busy} onClick={back}>Back</Button> : null}
            <Button type="button" disabled={read.isPending} loading={check.isPending || save.isPending} loadingLabel={save.isPending ? 'Importing…' : 'Checking…'} onClick={() => void next()}>{step === 4 ? `Import ${count(adds, 'lead')}` : 'Next'}</Button>
          </div>
        ) : null}
      </Card>

      <EarlierImports ask={takeBack.ask} busy={takeBack.busy} />
      {takeBack.confirmDialog}
    </AppLayout>
  );
}

function Field({ id, label, hint, wide, children }: { id: string; label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('min-w-0 space-y-1.5', wide && 'sm:col-span-2')}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function EarlierImports({ ask, busy }: { ask: (batch: ImportBatch) => Promise<boolean>; busy: string | null }) {
  const access = useCrmAccess();
  const imports = useImports();
  return (
    <Panel title="Earlier imports">
      <QueryState query={imports} what="imports" rows={2} cols={4} empty={<p className="text-sm text-muted-foreground">No list was imported yet.</p>}>
        {(all) => (
          <Table>
            <TableHeader><TableRow><TableHead>File</TableHead><TableHead>When</TableHead><TableHead>Shop</TableHead><TableHead>Leads added</TableHead><TableHead>Rows skipped</TableHead><TableHead><span className="sr-only">Take back</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {all.map((one) => (
                <TableRow key={one.id}>
                  <TableCell className="wrap-anywhere">{one.fileName}</TableCell><TableCell>{whenText(one.createdAt)}</TableCell><TableCell>{access.shops.find((shop) => shop.id === one.shopId)?.name ?? '–'}</TableCell><TableCell>{one.added}</TableCell><TableCell>{one.skipped}</TableCell>
                  <TableCell className="text-right">{one.takenBackAt ? <span className="text-muted-foreground">Taken back</span> : one.mayTakeBack === false ? null : <Button type="button" size="sm" variant="outline" aria-label={`Take back ${one.fileName}`} loading={busy === one.id} disabled={busy !== null} onClick={() => void ask(one)}>Take back</Button>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </QueryState>
    </Panel>
  );
}

export default ImportLeadsPage;
