import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type Dimension,
  type DimensionValue,
  MAX_DIMENSIONS,
  useCreateDimension,
  useCreateDimensionValue,
  useDeleteDimension,
  useDeleteDimensionValue,
  useDimensions,
  useUpdateDimension,
  useUpdateDimensionValue,
} from '@/hooks/accounting/use-dimensions';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const caption = 'block text-xs font-medium text-muted-foreground';

/**
 * Accounting dimensions (accounting roadmap 2, slice 10.1a): up to five ways of slicing the books besides shop, such as
 * project or department. Journal lines carry a value of each, and reports can filter or split by them.
 */
export function DimensionsPage() {
  const canConfigure = hasPermission(useAuthStore((s) => s.user), 'accounting:close');
  const { data: dimensions, isLoading, isError } = useDimensions();
  const [adding, setAdding] = useState(false);
  const full = (dimensions?.length ?? 0) >= MAX_DIMENSIONS;

  return (
    <div className="space-y-6">
      <PageHeader title="Dimensions" description="Your own ways of slicing the books, such as project or department">
        {canConfigure && !adding ? (
          <Button onClick={() => setAdding(true)} disabled={full} title={full ? `A company can have at most ${MAX_DIMENSIONS} dimensions` : undefined}>
            New dimension
          </Button>
        ) : null}
      </PageHeader>

      <p className="text-sm text-muted-foreground">
        Pick a value on journal lines, invoices, credit notes and supplier bills (a bill line can have its own). The profit and loss can then show one
        column per value, and the trial balance, profit and loss and general ledger can show one value only.
      </p>

      {adding ? <NewDimension onDone={() => setAdding(false)} /> : null}

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the dimensions.
        </p>
      ) : isLoading ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading dimensions" />
      ) : !dimensions?.length ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-testid="no-dimensions">
          No dimensions yet.{canConfigure ? ' Add one, such as Project, then its values.' : ''}
        </p>
      ) : (
        <div className="space-y-4">
          {dimensions.map((d) => (
            <DimensionCard key={d.id} dimension={d} canConfigure={canConfigure} />
          ))}
          {full ? <p className="text-xs text-muted-foreground">That is the most a company can have ({MAX_DIMENSIONS}). Delete one not used yet, or rename one.</p> : null}
        </div>
      )}
    </div>
  );
}

function NewDimension({ onDone }: { onDone: () => void }) {
  const create = useCreateDimension();
  const [name, setName] = useState('');
  const [required, setRequired] = useState(false);
  const onSave = () =>
    create.mutate(
      { name: name.trim(), requiredOnPnl: required },
      {
        onSuccess: (d) => {
          toast.success(`${d.name} added. Now add its values.`);
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not add the dimension')),
      },
    );
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="new-dimension">
      <label className="block max-w-sm space-y-1">
        <span className={caption}>Name</span>
        <Input aria-label="Dimension name" placeholder="Project" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <RequiredCheckbox checked={required} onChange={setRequired} />
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={!name.trim() || create.isPending}>
          {create.isPending ? 'Adding…' : 'Add dimension'}
        </Button>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function RequiredCheckbox({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        Required on journal income and expense lines
        <span className="block text-xs text-muted-foreground">
          Asked on journal entries saved from now on (not on opening balances); what is already posted stays as it is. Invoices and bills can carry a
          value but never need one.
        </span>
      </span>
    </label>
  );
}

function DimensionCard({ dimension, canConfigure }: { dimension: Dimension; canConfigure: boolean }) {
  const update = useUpdateDimension();
  const remove = useDeleteDimension();
  const { confirm, confirmDialog } = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(dimension.name);
  const change = (input: { name?: string; requiredOnPnl?: boolean; isActive?: boolean }, done: string) =>
    update.mutate(
      { id: dimension.id, ...input },
      {
        onSuccess: () => {
          toast.success(done);
          setRenaming(false);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not change the dimension')),
      },
    );
  const onDelete = async () => {
    if (
      !(await confirm({
        title: `Delete ${dimension.name} and its values?`,
        description: 'Only possible while none of them is used.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    )
      return;
    void remove.mutateAsync(dimension.id).then(() => toast.success(`${dimension.name} deleted`), (e) => toast.error(getApiErrorMessage(e, 'Could not delete the dimension')));
  };

  return (
    <section className={cn('rounded-xl border border-border bg-card', !dimension.isActive && 'opacity-80')} data-testid={`dimension-${dimension.name}`}>
      {confirmDialog}
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
        <div className="space-y-2">
          {renaming ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="New name" className="h-8 w-56" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
              <Button size="sm" disabled={!name.trim() || update.isPending} onClick={() => change({ name: name.trim() }, 'Renamed')}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <h2 className="text-base font-semibold">
              {dimension.name}
              {!dimension.isActive ? <span className="ml-2 text-xs font-normal text-muted-foreground">(not in use)</span> : null}
            </h2>
          )}
          <RequiredCheckbox
            checked={dimension.requiredOnPnl}
            disabled={!canConfigure || update.isPending || !dimension.isActive}
            onChange={(v) => change({ requiredOnPnl: v }, v ? `${dimension.name} is now required on income and expense lines` : `${dimension.name} is no longer required`)}
          />
        </div>
        {canConfigure ? (
          <div className="flex flex-wrap gap-2">
            {!renaming ? (
              <Button size="sm" variant="outline" onClick={() => setRenaming(true)}>
                Rename
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={update.isPending}
              onClick={() => change({ isActive: !dimension.isActive }, dimension.isActive ? `${dimension.name} is no longer offered on new entries` : `${dimension.name} is in use again`)}
            >
              {dimension.isActive ? 'Stop using' : 'Use again'}
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending} onClick={() => void onDelete()}>
              Delete
            </Button>
          </div>
        ) : null}
      </header>
      <ValuesTable dimension={dimension} canConfigure={canConfigure} />
    </section>
  );
}

function ValuesTable({ dimension, canConfigure }: { dimension: Dimension; canConfigure: boolean }) {
  const create = useCreateDimensionValue();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const onAdd = () =>
    create.mutate(
      { dimensionId: dimension.id, code: code.trim(), name: name.trim() },
      {
        onSuccess: (v) => {
          toast.success(`${v.code} added`);
          setCode('');
          setName('');
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not add the value')),
      },
    );
  return (
    <div className="overflow-x-auto">
      <table data-mobile="off" className="w-full min-w-[32rem] text-sm max-md:block max-md:min-w-0">
        <thead className="max-md:hidden border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className="w-36 px-4 py-2 font-medium">Code</th>
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="w-48 px-4 py-2 font-medium" />
          </tr>
        </thead>
        {/* Phones: one line per value, its code under the name; the new value's boxes take their own row. */}
        <tbody className="max-md:block">
          {dimension.values.length === 0 ? (
            <tr>
              <td colSpan={3} className="px-4 py-3 text-muted-foreground">
                No values yet.
              </td>
            </tr>
          ) : (
            dimension.values.map((v) => <ValueRow key={v.id} value={v} canConfigure={canConfigure} />)
          )}
        </tbody>
        {canConfigure ? (
          <tfoot className="border-t border-border bg-muted/30 max-md:block">
            <tr className="max-md:grid max-md:grid-cols-[1fr_2fr] max-md:gap-2 max-md:p-4">
              <td className="px-4 py-2 max-md:p-0!">
                <Input aria-label={`New ${dimension.name} code`} className="h-8" placeholder="Code" maxLength={30} value={code} onChange={(e) => setCode(e.target.value)} />
              </td>
              <td className="px-4 py-2 max-md:p-0!">
                <Input aria-label={`New ${dimension.name} name`} className="h-8" placeholder="Name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </td>
              <td className="px-4 py-2 text-right max-md:col-span-2 max-md:p-0! max-md:[&>button]:w-full">
                <Button size="sm" disabled={!code.trim() || !name.trim() || create.isPending} onClick={onAdd}>
                  Add value
                </Button>
              </td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function ValueRow({ value, canConfigure }: { value: DimensionValue; canConfigure: boolean }) {
  const update = useUpdateDimensionValue();
  const remove = useDeleteDimensionValue();
  const onToggle = () =>
    update.mutate(
      { id: value.id, isActive: !value.isActive },
      {
        onSuccess: () => toast.success(value.isActive ? `${value.code} is no longer offered on new entries` : `${value.code} is in use again`),
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not change the value')),
      },
    );
  const onDelete = () =>
    void remove.mutateAsync(value.id).then(() => toast.success(`${value.code} deleted`), (e) => toast.error(getApiErrorMessage(e, 'Could not delete the value')));
  return (
    <tr className={cn('border-b border-border/60 last:border-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:px-4 max-md:py-1.5', !value.isActive && 'text-muted-foreground')}>
      <td className="px-4 py-2 font-mono text-xs max-md:row-start-2 max-md:p-0! max-md:text-muted-foreground">{value.code}</td>
      <td className="px-4 py-2 max-md:row-start-1 max-md:p-0!">
        {value.name}
        {!value.isActive ? <span className="ml-2 text-xs">(not in use)</span> : null}
      </td>
      <td className="px-4 py-2 text-right max-md:row-span-2 max-md:row-start-1 max-md:col-start-2 max-md:-mr-3 max-md:p-0!">
        {canConfigure ? (
          <span className="inline-flex gap-1">
            <Button size="sm" variant="ghost" aria-label={`${value.isActive ? 'Stop using' : 'Use again'} ${value.code}`} disabled={update.isPending} onClick={onToggle}>
              {value.isActive ? 'Stop using' : 'Use again'}
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" aria-label={`Delete ${value.code}`} disabled={remove.isPending} onClick={onDelete}>
              Delete
            </Button>
          </span>
        ) : null}
      </td>
    </tr>
  );
}

export default DimensionsPage;
