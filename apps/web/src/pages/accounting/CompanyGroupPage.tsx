import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type CompanyGroup,
  useAddGroupMember,
  useCompanyGroup,
  useCreateCompanyGroup,
  useDeleteCompanyGroup,
  useGroupCandidates,
  useRemoveGroupMember,
  useRenameCompanyGroup,
} from '@/hooks/accounting/use-company-group';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { selectClass } from './StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';

/**
 * The company group (accounting roadmap 2, slice 10.2a): this company and others whose books are reported together.
 * This company owns the group; a company joins only when the person adding it can close its books, and only with its
 * books in the group's currency.
 */
export function CompanyGroupPage() {
  const canConfigure = hasPermission(useAuthStore((s) => s.user), 'accounting:close');
  const { data, isLoading, isError } = useCompanyGroup();

  return (
    <div className="space-y-6">
      <PageHeader title="Company group" description="Companies whose books are reported together" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Add the other companies you run to see one trial balance, profit and loss and balance sheet for all of them. Each company keeps its own books;
        the group reports add them up. Amounts between companies of the group, such as sales from one to another, are not taken out yet.
      </p>

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the company group.
        </p>
      ) : isLoading || !data ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading the company group" />
      ) : data.memberOf ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm" data-testid="group-member-of">
          This company is in <span className="font-medium">{data.memberOf.name}</span>, the group of {data.memberOf.parent.code} {data.memberOf.parent.name}.
          Its group reports are read in {data.memberOf.parent.name}.
        </p>
      ) : data.group ? (
        <GroupCard group={data.group} canConfigure={canConfigure} />
      ) : canConfigure ? (
        <NewGroup />
      ) : (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">This company has no group.</p>
      )}
    </div>
  );
}

function NewGroup() {
  const create = useCreateCompanyGroup();
  const [name, setName] = useState('');
  const onSave = () =>
    create.mutate(name.trim(), {
      onSuccess: () => toast.success('Group made. Now add your other companies.'),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not make the group')),
    });
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="new-group">
      <p className="text-sm">This company has no group yet. Make one, with this company as its parent.</p>
      <label className="block max-w-sm space-y-1">
        <span className={caption}>Group name</span>
        <Input aria-label="Group name" placeholder="Acme group" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <Button onClick={onSave} disabled={!name.trim() || create.isPending}>
        {create.isPending ? 'Making…' : 'Make group'}
      </Button>
    </div>
  );
}

function GroupCard({ group, canConfigure }: { group: CompanyGroup; canConfigure: boolean }) {
  const rename = useRenameCompanyGroup();
  const remove = useDeleteCompanyGroup();
  const removeMember = useRemoveGroupMember();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(group.name);

  const onRename = () =>
    rename.mutate(name.trim(), {
      onSuccess: () => {
        toast.success('Group renamed');
        setRenaming(false);
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not rename the group')),
    });
  const onDelete = () => {
    if (!window.confirm(`End ${group.name}? Its companies and their books stay as they are; only the group reports stop.`)) return;
    remove.mutate(undefined, {
      onSuccess: () => toast.success('Group ended'),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not end the group')),
    });
  };
  const onRemove = (companyId: string, label: string) => {
    if (!window.confirm(`Take ${label} out of the group? Its books stay as they are.`)) return;
    removeMember.mutate(companyId, {
      onSuccess: () => toast.success(`${label} taken out of the group`),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not take the company out')),
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="group-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {renaming ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="Group name" className="w-64 max-w-full" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              <Button size="sm" onClick={onRename} disabled={!name.trim() || rename.isPending}>
                Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div>
              <h2 className="text-base font-semibold">{group.name}</h2>
              <p className="text-xs text-muted-foreground">Books in {group.baseCurrency ?? '—'}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link to="/accounting/reports/group">Group reports</Link>
            </Button>
            {canConfigure && !renaming ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setRenaming(true)}>
                  Rename
                </Button>
                <Button size="sm" variant="outline" onClick={onDelete} disabled={remove.isPending}>
                  End group
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Companies in the group">
          {group.members.map((m) => {
            const label = `${m.code} ${m.name}`;
            return (
              <li key={m.companyId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{m.name}</span> <span className="text-muted-foreground">{m.code}</span>
                  {m.isParent ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Parent</span> : null}
                </span>
                {canConfigure && !m.isParent ? (
                  <Button size="sm" variant="ghost" aria-label={`Take ${label} out`} onClick={() => onRemove(m.companyId, label)} disabled={removeMember.isPending}>
                    Take out
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      {canConfigure ? <AddCompany /> : null}
    </div>
  );
}

function AddCompany() {
  const { data: candidates, isLoading } = useGroupCandidates(true);
  const add = useAddGroupMember();
  const [companyId, setCompanyId] = useState('');
  const open = (candidates ?? []).filter((c) => c.reason !== 'Already in this group');
  const chosen = open.find((c) => c.companyId === companyId);

  const onAdd = () =>
    add.mutate(companyId, {
      onSuccess: () => {
        toast.success(`${chosen?.name ?? 'Company'} added to the group`);
        setCompanyId('');
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not add the company')),
    });

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="add-company">
      <h3 className="text-sm font-semibold">Add a company</h3>
      {isLoading ? (
        <div className="h-9 w-72 animate-pulse rounded-md bg-muted" aria-busy="true" aria-label="Loading your companies" />
      ) : !open.length ? (
        <p className="text-sm text-muted-foreground">You belong to no other company that could join. Companies you are invited to appear here.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-sm">
              <span className={caption}>Company</span>
              <select aria-label="Company to add" className={`${selectClass} w-72 max-w-full`} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                <option value="">Choose a company</option>
                {open.map((c) => (
                  <option key={c.companyId} value={c.companyId} disabled={Boolean(c.reason)}>
                    {c.code} {c.name}
                    {c.reason ? ` (${c.reason.toLowerCase()})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button onClick={onAdd} disabled={!chosen || Boolean(chosen.reason) || add.isPending}>
              {add.isPending ? 'Adding…' : 'Add to group'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            You can add a company where you can close the books, that uses accounting, with its books in the group&apos;s currency and in no other group.
          </p>
        </>
      )}
    </div>
  );
}

export default CompanyGroupPage;
