import { useState } from 'react';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useCreateSalaryComponent, useSalaryComponents, useUpdateSalaryComponent, type SalaryComponent } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { saveProblem } from '../roster/save-problem';
import { Badge, Button, Card, EmptyState } from '../ui/basics';
import { RowMenu } from '../ui/dialogs';
import { Checkbox, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { ArchiveComponentDialog } from './ArchiveComponentDialog';
import { calcProblem, PartCalcFields, sentCalc, type PartCalc } from './PartCalcFields';
import { PartKindDialog } from './PartKindDialog';
import { changedMarks, kindOf, kindsOf, PART_CALCS, type TaxMarks, WAGE_GROUPS } from './pay-part-text';
import { TaxMarkFields } from './TaxMarkFields';
import { employeeCountOf } from './payroll-format';
import { PayrollTabs } from './PayrollTabs';
import { RenameComponentDialog } from './RenameComponentDialog';

const TYPES = [{ value: 'EARNING', label: 'Earning' }, { value: 'DEDUCTION', label: 'Deduction' }];

/** What a pay structure can use. In a company with the new payroll each one has a kind, in place of the mark "statutory". */
export function ComponentsPage() {
  const hasKinds = !!usePaySetup().data;
  const components = useSalaryComponents();
  const update = useUpdateSalaryComponent();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  /** Set when the server says people still have the component being archived. */
  const [inUse, setInUse] = useState<{ component: SalaryComponent; employeeCount: number | null } | null>(null);
  const [renaming, setRenaming] = useState<SalaryComponent | null>(null);
  const [settingKind, setSettingKind] = useState<SalaryComponent | null>(null);

  async function toggle(component: SalaryComponent) {
    try {
      await update.mutateAsync({ id: component.id, payload: { isActive: !component.isActive } });
      showActionSuccess({ message: component.isActive ? 'Component archived' : 'Component restored' });
    } catch (err: unknown) {
      if (component.isActive && getApiErrorCode(err) === 'COMPONENT_IN_USE') {
        setInUse({ component, employeeCount: employeeCountOf(err) });
        return;
      }
      showActionError({ message: getApiErrorMessage(err, 'Could not change the component') });
    }
  }

  function kindCell(row: SalaryComponent) {
    if (row.kind) {
      return (
        <>
          {kindOf(row.kind)?.label ?? row.kind}
          {/* Only the exception: there is no room for a column of its own. */}
          {row.reducedForUnpaid === false && <span className="hr-foot block text-hr-muted">Not reduced for unpaid days</span>}
        </>
      );
    }
    return canManage ? <Button look="secondary" size="small" aria-label={`Set the kind of ${row.name}`} onClick={() => setSettingKind(row)}>Set the kind</Button> : 'Not set';
  }
  // With kinds together at most 1,030 pixels, so that the menu is not out of sight on a laptop.
  const columns: Column<SalaryComponent>[] = [
    { key: 'code', header: 'Code', width: hasKinds ? 100 : 130, cell: (row) => row.code },
    { key: 'name', header: 'Name', cell: (row) => row.name },
    { key: 'type', header: 'Type', width: hasKinds ? 84 : 130, cell: (row) => <span className="text-hr-muted">{row.type === 'EARNING' ? 'Earning' : 'Deduction'}</span> },
    ...(hasKinds ? [
      { key: 'kind', header: 'Kind', width: 140, cell: kindCell },
      { key: 'counts', header: 'Counts for PF and ESI', width: 134, cell: (row: SalaryComponent) => (row.wageGroup ? WAGE_GROUPS[row.wageGroup] : '—') },
      { key: 'calc', header: 'Typed as', width: 130, cell: (row: SalaryComponent) => (row.calc === 'PERCENT' ? `A percentage of ${components.data?.find(({ id }) => id === row.percentOfId)?.name ?? 'another part'}` : PART_CALCS.FIXED) },
    ] : [{ key: 'statutory', header: 'Statutory', width: 110, cell: (row: SalaryComponent) => (row.isStatutory ? 'Yes' : 'No') }]),
    { key: 'status', header: 'Status', width: hasKinds ? 96 : 130, cell: (row) => <Badge status={row.isActive ? 'active' : 'archived'} /> },
    ...(canManage && hasKinds ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row: SalaryComponent) => (
        <RowMenu
          name={row.name}
          items={[
            // Without a kind the button for it stands in the row.
            ...(row.kind ? [{ label: 'Change the kind', icon: 'edit' as const, onSelect: () => setSettingKind(row) }] : []),
            { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(row) },
            row.isActive
              ? { label: 'Archive', icon: 'minus', danger: true, onSelect: () => void toggle(row) }
              : { label: 'Restore', icon: 'refresh', onSelect: () => void toggle(row) },
          ]}
        />
      ),
    }] : []),
    ...(canManage && !hasKinds ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 190, right: true,
      cell: (row: SalaryComponent) => {
        const label = row.isActive ? 'Archive' : 'Restore';
        return (
          <span className="inline-flex">
            <Button look="tertiary" size="small" disabled={update.isPending} aria-label={`Rename ${row.name}`} onClick={() => setRenaming(row)}>Rename</Button>
            <Button look="tertiary" size="small" disabled={update.isPending} aria-label={`${label} ${row.name}`} onClick={() => void toggle(row)}>{label}</Button>
          </span>
        );
      },
    }] : []),
  ];
  const title = hasKinds ? 'Pay parts' : 'Components';
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: title }]}
        title={title}
        subtitle="The earnings and deductions a pay structure can use."
      />
      <PayrollTabs />
      <Loaded query={components}>
        {(rows) => (rows.length
          ? <DataTable caption="Pay components" columns={columns} rows={rows} rowKey={(row) => row.id} />
          : <EmptyState icon="file" title={hasKinds ? 'No pay parts yet' : 'No components yet'} body={canManage ? 'Add basic pay, allowances and deductions below.' : 'They are listed here once somebody adds one.'} />)}
      </Loaded>
      {canManage && <AddComponentCard hasKinds={hasKinds} parts={components.data ?? []} />}
      {inUse && <ArchiveComponentDialog {...inUse} onClose={() => setInUse(null)} />}
      {renaming && <RenameComponentDialog component={renaming} onClose={() => setRenaming(null)} />}
      {settingKind && <PartKindDialog part={settingKind} onClose={() => setSettingKind(null)} />}
    </>
  );
}

const AN_AMOUNT: PartCalc = { calc: 'FIXED', percentOfId: '' };
const BLANK = { code: '', name: '', type: 'EARNING' as SalaryComponent['type'], isStatutory: false };

function AddComponentCard({ hasKinds, parts }: { hasKinds: boolean; parts: SalaryComponent[] }) {
  const create = useCreateSalaryComponent();
  const [draft, setDraft] = useState(BLANK);
  const [chosenKind, setKind] = useState('');
  const [chosenCalc, setCalc] = useState(AN_AMOUNT);
  const [reducedForUnpaid, setReduced] = useState(true);
  const [chosenMarks, setMarks] = useState<{ kind: string; marks: TaxMarks } | null>(null);
  const [errors, setErrors] = useState<{ code?: string; name?: string; kind?: string; calc?: string; percentOfId?: string }>({});
  // A kind belongs to one type, so it is gone with the other one.
  const kind = kindsOf(draft.type).find(({ value }) => value === chosenKind);
  // A deduction is always an amount, and no day changes it.
  const hasDays = hasKinds && draft.type === 'EARNING';
  const calc = hasDays ? chosenCalc : AN_AMOUNT;
  // An older server knows no marks, and without any part nobody can tell. Another kind starts with its own.
  const knowsMarks = parts.length === 0 || parts.some(({ countsForPt }) => countsForPt !== undefined);
  const marks = !hasDays || !knowsMarks ? undefined : chosenMarks?.kind === kind?.value ? chosenMarks?.marks : kind?.marks;
  const set = (patch: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...patch }));

  async function add() {
    const [code, name] = [draft.code.trim().toUpperCase(), draft.name.trim()];
    const found = { ...(code ? {} : { code: 'Type a code' }), ...(name ? {} : { name: 'Type a name' }), ...(kind || !hasKinds ? {} : { kind: 'Choose a kind' }), ...calcProblem(calc) };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await create.mutateAsync(hasKinds ? { code, name, type: draft.type, kind: kind?.value, ...(calc.calc === 'PERCENT' && sentCalc(calc)), ...(hasDays && !reducedForUnpaid && { reducedForUnpaid }), ...(marks && changedMarks(marks, kind?.marks)) } : { ...draft, code, name });
      showActionSuccess({ message: hasKinds ? 'Pay part added' : 'Component added' });
      setDraft(BLANK);
      setKind('');
      setCalc(AN_AMOUNT);
      setReduced(true);
      setMarks(null);
    } catch (err: unknown) {
      const { fields } = saveProblem(err, hasKinds ? ['kind', 'calc', 'percentOfId'] : []);
      if (Object.keys(fields).length > 0) return setErrors(fields);
      showActionError({ message: getApiErrorMessage(err, 'Could not add the component') });
    }
  }

  return (
    <Card className="p-5">
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!create.isPending) void add(); }}>
        <h2 className="hr-headline">{hasKinds ? 'Add a pay part' : 'Add a component'}</h2>
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <TextField label="Code" placeholder="BONUS" helper="Up to 20 characters." maxLength={20} value={draft.code} onChange={(code) => set({ code: code.toUpperCase() })} className="w-[180px]" error={errors.code} />
          <TextField label="Name" placeholder="Festival bonus" helper="Up to 100 characters." maxLength={100} value={draft.name} onChange={(name) => set({ name })} className="min-w-[220px] flex-1" error={errors.name} />
          <SelectField label="Type" value={draft.type} onChange={(type) => set({ type: type as SalaryComponent['type'] })} options={TYPES} className="w-[180px]" />
          {hasKinds && <SelectField label="Kind" placeholder="Choose a kind" value={kind?.value ?? ''} onChange={setKind} options={kindsOf(draft.type)} className="min-w-[220px]" error={errors.kind} />}
          {hasDays && <PartCalcFields value={calc} onChange={setCalc} parts={parts} errors={errors} className="min-w-[220px]" />}
          <Button type="submit" className="sm:mt-[25px]" busy={create.isPending && 'Adding'}>{hasKinds ? 'Add pay part' : 'Add component'}</Button>
        </div>
        {hasDays && <div className="mt-4"><Checkbox showLabel label="Reduced for unpaid days" checked={reducedForUnpaid} onChange={setReduced} /></div>}
        {marks && kind && <div className="mt-4 flex flex-col gap-3"><TaxMarkFields value={marks} onChange={(next) => setMarks({ kind: kind.value, marks: next })} /></div>}
        {!hasKinds && <div className="mt-4"><Checkbox showLabel label="Statutory (PF, ESI, TDS…)" checked={draft.isStatutory} onChange={(isStatutory) => set({ isStatutory })} /></div>}
      </form>
    </Card>
  );
}
