import { useState } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  useCreateSalaryComponent,
  useSalaryComponents,
  useUpdateSalaryComponent,
  type SalaryComponent,
} from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { LabelledField } from '../employees/LabelledField';
import { ArchiveComponentDialog } from './ArchiveComponentDialog';
import { employeeCountOf } from './payroll-format';

export function ComponentsTab() {
  const components = useSalaryComponents();
  const create = useCreateSalaryComponent();
  const update = useUpdateSalaryComponent();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const [draft, setDraft] = useState({ code: '', name: '', type: 'EARNING' as SalaryComponent['type'], isStatutory: false });
  /** Set when the server says people still have the component being archived. */
  const [inUse, setInUse] = useState<{ component: SalaryComponent; employeeCount: number | null } | null>(null);

  async function onAdd() {
    if (!draft.code.trim() || !draft.name.trim()) {
      toast.error('A component needs a code and a name');
      return;
    }
    try {
      await create.mutateAsync({
        code: draft.code.trim().toUpperCase(),
        name: draft.name.trim(),
        type: draft.type,
        isStatutory: draft.isStatutory,
      });
      showActionSuccess({ message: 'Component added' });
      setDraft({ code: '', name: '', type: 'EARNING', isStatutory: false });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not add the component') });
    }
  }

  async function onToggle(component: SalaryComponent) {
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

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Salary components</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <QueryState
          query={components}
          what="salary components"
          empty={<p className="text-sm text-muted-foreground">{canManage ? 'No components yet. Add basic pay, allowances and deductions below.' : 'No components yet.'}</p>}
        >
          {(rows) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead data-mobile-cell="title">Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Statutory</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} data-testid={`component-${c.code}`} className={cn(!c.isActive && 'opacity-60')}>
                    <TableCell className="font-mono text-xs">{c.code}</TableCell>
                    <TableCell className="text-sm font-medium">{c.name}</TableCell>
                    <TableCell><Badge variant={c.type === 'EARNING' ? 'default' : 'secondary'}>{c.type === 'EARNING' ? 'Earning' : 'Deduction'}</Badge></TableCell>
                    <TableCell className="text-sm">{c.isStatutory ? 'Yes' : '—'}</TableCell>
                    <TableCell className="text-right">
                      {canManage ? (
                        <Button variant="ghost" size="sm" aria-label={`${c.isActive ? 'Archive' : 'Restore'} ${c.name}`} disabled={update.isPending} onClick={() => void onToggle(c)}>
                          {c.isActive ? 'Archive' : 'Restore'}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </QueryState>
        {canManage ? <form
          className="flex flex-wrap items-end gap-2 border-t pt-4 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0 max-md:[&>button]:col-span-2"
          onSubmit={(e) => { e.preventDefault(); void onAdd(); }}
        >
          <LabelledField label="Code">
            {(control) => <Input {...control} className="w-28 font-mono uppercase max-md:w-full" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} placeholder="HRA" />}
          </LabelledField>
          <LabelledField label="Name">
            {(control) => <Input {...control} className="w-52 max-md:w-full" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="House allowance" />}
          </LabelledField>
          <LabelledField label="Type">
            {(control) => (
              <Select value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v as SalaryComponent['type'] })}>
                <SelectTrigger {...control} className="w-40 max-md:w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="EARNING">Earning</SelectItem>
                  <SelectItem value="DEDUCTION">Deduction</SelectItem>
                </SelectContent>
              </Select>
            )}
          </LabelledField>
          <label className="mb-1 flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={draft.isStatutory} onChange={(e) => setDraft({ ...draft, isStatutory: e.target.checked })} />
            Statutory (PF, ESI, TDS…)
          </label>
          <Button type="submit" loading={create.isPending} loadingLabel="Adding…">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add component
          </Button>
        </form> : null}
        {inUse ? <ArchiveComponentDialog {...inUse} onClose={() => setInUse(null)} /> : null}
      </CardContent>
    </Card>
  );
}
