import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type CompanyGroup,
  type GroupPartyType,
  useAddGroupMember,
  useCompanyGroup,
  useCreateCompanyGroup,
  useDeleteCompanyGroup,
  useGroupCandidates,
  useGroupParties,
  useLinkGroupParty,
  useRemoveGroupMember,
  useRenameCompanyGroup,
} from '@/hooks/accounting/use-company-group';
import { useCustomerSearch } from '@/hooks/use-customers';
import { useConfirm } from '@/hooks/use-confirm';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { selectClass } from './StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';

/**
 * The company group (accounting roadmap 2, slices 10.2a to 10.2c): this company and others whose books are reported
 * together. This company owns the group; a company joins only when the person adding it can close its books. A company
 * with books in another currency is converted with this company's exchange rates. Every company of the group links its
 * customers and suppliers that are other group companies, so group reports take out what is between them.
 */
export function CompanyGroupPage() {
  const canConfigure = hasPermission(useAuthStore((s) => s.user), 'accounting:close');
  const { data, isLoading, isError } = useCompanyGroup();

  return (
    <div className="space-y-6">
      <PageHeader title="Company group" description="Companies whose books are reported together" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Add the other companies you run to see one trial balance, profit and loss and balance sheet for all of them. Each company keeps its own books;
        the group reports add them up, and take out amounts between the companies through the customers and suppliers you link below.
      </p>

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the company group.
        </p>
      ) : isLoading || !data ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading the company group" />
      ) : data.memberOf ? (
        <>
          <p className="rounded-xl border border-border bg-card p-4 text-sm" data-testid="group-member-of">
            This company is in <span className="font-medium">{data.memberOf.name}</span>, the group of {data.memberOf.parent.code} {data.memberOf.parent.name}.
            Its group reports are read in {data.memberOf.parent.name}.
          </p>
          <GroupParties canConfigure={canConfigure} />
        </>
      ) : data.group ? (
        <>
          <GroupCard group={data.group} canConfigure={canConfigure} />
          {data.group.members.length > 1 ? <GroupParties canConfigure={canConfigure} /> : null}
        </>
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
  const { confirm, confirmDialog } = useConfirm();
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
  const onDelete = async () => {
    if (
      !(await confirm({
        title: `End ${group.name}?`,
        description: 'Its companies and their books stay as they are; only the group reports stop.',
        confirmLabel: 'End the group',
        variant: 'destructive',
      }))
    )
      return;
    remove.mutate(undefined, {
      onSuccess: () => toast.success('Group ended'),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not end the group')),
    });
  };
  const onRemove = async (companyId: string, label: string) => {
    if (!(await confirm({ title: `Take ${label} out of the group?`, description: 'Its books stay as they are.', confirmLabel: 'Take it out', variant: 'destructive' }))) return;
    removeMember.mutate(companyId, {
      onSuccess: () => toast.success(`${label} taken out of the group`),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not take the company out')),
    });
  };

  return (
    <div className="space-y-4">
      {confirmDialog}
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
                <Button size="sm" variant="outline" onClick={() => void onDelete()} disabled={remove.isPending}>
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
                  {!m.isParent && m.baseCurrency && m.baseCurrency !== group.baseCurrency ? (
                    <span className="ml-2 rounded bg-amber-500/10 px-1.5 py-0.5 text-xs text-amber-800 dark:text-amber-300">Books in {m.baseCurrency}, converted</span>
                  ) : null}
                </span>
                {canConfigure && !m.isParent ? (
                  <Button size="sm" variant="ghost" aria-label={`Take ${label} out`} onClick={() => void onRemove(m.companyId, label)} disabled={removeMember.isPending}>
                    Take out
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      {canConfigure ? <AddCompany group={group} /> : null}
    </div>
  );
}

function AddCompany({ group }: { group: CompanyGroup }) {
  const { data: candidates, isLoading } = useGroupCandidates(true);
  const add = useAddGroupMember();
  const [companyId, setCompanyId] = useState('');
  const open = (candidates ?? []).filter((c) => c.reason !== 'Already in this group');
  const chosen = open.find((c) => c.companyId === companyId);
  const otherCurrency = (c: { baseCurrency: string | null }) => Boolean(c.baseCurrency && group.baseCurrency && c.baseCurrency !== group.baseCurrency);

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
                    {c.reason ? ` (${c.reason.toLowerCase()})` : otherCurrency(c) ? ` (books in ${c.baseCurrency})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button onClick={onAdd} disabled={!chosen || Boolean(chosen.reason) || add.isPending}>
              {add.isPending ? 'Adding…' : 'Add to group'}
            </Button>
          </div>
          {chosen && !chosen.reason && otherCurrency(chosen) ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm" data-testid="currency-warning">
              Its books are in {chosen.baseCurrency}. Group reports convert them with {group.parent.name}&apos;s exchange rates, so keep {chosen.baseCurrency} rates up to date on the{' '}
              <Link to="/accounting/exchange-rates" className="font-medium text-primary underline-offset-4 hover:underline">
                Exchange rates
              </Link>{' '}
              page.
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            You can add a company where you can close the books, that uses accounting and is in no other group. Its books can be in another currency.
          </p>
        </>
      )}
    </div>
  );
}

const partyLabel = (t: GroupPartyType) => (t === 'CUSTOMER' ? 'Customer' : 'Supplier');

/**
 * This company's customers and suppliers that are other companies of the group (slice 10.2b). Linking one lets group
 * reports take out its sales, purchases and balances between the companies; nothing is posted.
 */
function GroupParties({ canConfigure }: { canConfigure: boolean }) {
  const { data, isLoading, isError } = useGroupParties();
  const link = useLinkGroupParty();
  const { confirm, confirmDialog } = useConfirm();

  const onUnlink = async (partyType: GroupPartyType, partyId: string, label: string) => {
    if (
      !(await confirm({
        title: `Stop treating ${label} as a group company?`,
        description: 'Group reports will include its amounts again.',
        confirmLabel: 'Unlink',
      }))
    )
      return;
    link.mutate(
      { partyType, partyId, groupCompanyId: null },
      { onSuccess: () => toast.success(`${label} unlinked`), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not unlink')) },
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="group-parties">
      {confirmDialog}
      <div>
        <h3 className="text-sm font-semibold">Customers and suppliers that are group companies</h3>
        <p className="text-xs text-muted-foreground">
          Link the customer or supplier record you use for another company of the group. Group reports then take out what is between the companies: sales and
          purchases to each other, and what one owes the other. Each company links its own.
        </p>
      </div>
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load the linked customers and suppliers.
        </p>
      ) : isLoading || !data ? (
        <div className="h-16 animate-pulse rounded-lg bg-muted" aria-busy="true" aria-label="Loading linked customers and suppliers" />
      ) : (
        <>
          {data.links.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Linked customers and suppliers">
              {data.links.map((l) => {
                const label = `${l.code} ${l.name}`;
                return (
                  <li key={`${l.partyType}-${l.partyId}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span>
                      <span className="text-muted-foreground">{partyLabel(l.partyType)}</span> <span className="font-medium">{label}</span>{' '}
                      <span className="text-muted-foreground">is</span>{' '}
                      {l.company ? (
                        `${l.company.code} ${l.company.name}`
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400">a company no longer in the group (ignored)</span>
                      )}
                    </span>
                    {canConfigure ? (
                      <Button size="sm" variant="ghost" aria-label={`Unlink ${label}`} onClick={() => void onUnlink(l.partyType, l.partyId, label)} disabled={link.isPending}>
                        Unlink
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None linked yet. Until then, amounts between the companies stay in the group reports.</p>
          )}
          {canConfigure && data.companies.length ? <LinkParty companies={data.companies} linked={new Set(data.links.map((l) => `${l.partyType}-${l.partyId}`))} /> : null}
        </>
      )}
    </div>
  );
}

function LinkParty({ companies, linked }: { companies: { companyId: string; code: string; name: string }[]; linked: Set<string> }) {
  const link = useLinkGroupParty();
  const [partyType, setPartyType] = useState<GroupPartyType>('CUSTOMER');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<PartyOption | null>(null);
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0].companyId : '');
  const partyId = chosen?.id ?? '';
  const pick = { value: partyId, linked, onChoose: setChosen };

  const onLink = () =>
    link.mutate(
      { partyType, partyId, groupCompanyId: companyId },
      {
        onSuccess: () => {
          toast.success(`${chosen?.label ?? partyLabel(partyType)} linked`);
          setChosen(null);
          setSearch('');
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not link')),
      },
    );

  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3" data-testid="link-party">
      <label className="space-y-1 text-sm">
        <span className={caption}>Kind</span>
        <select
          aria-label="Customer or supplier"
          className={`${selectClass} w-36`}
          value={partyType}
          onChange={(e) => {
            setPartyType(e.target.value as GroupPartyType);
            setChosen(null);
          }}
        >
          <option value="CUSTOMER">Customer</option>
          <option value="SUPPLIER">Supplier</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className={caption}>Find</span>
        <Input aria-label="Find by name or code" className="w-48 max-w-full" placeholder="Name or code" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      {/* Only the kind chosen is looked up. */}
      {partyType === 'CUSTOMER' ? <CustomerPick search={search} {...pick} /> : <SupplierPick search={search} {...pick} />}
      <label className="space-y-1 text-sm">
        <span className={caption}>Is the group company</span>
        <select aria-label="Group company" className={`${selectClass} w-56 max-w-full`} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">Choose</option>
          {companies.map((c) => (
            <option key={c.companyId} value={c.companyId}>
              {c.code} {c.name}
            </option>
          ))}
        </select>
      </label>
      <Button onClick={onLink} disabled={!chosen || !companyId || link.isPending}>
        {link.isPending ? 'Linking…' : 'Link'}
      </Button>
    </div>
  );
}

type PartyOption = { id: string; label: string };
type PickProps = { search: string; value: string; linked: Set<string>; onChoose: (o: PartyOption | null) => void };

function CustomerPick({ search, ...rest }: PickProps) {
  const { data } = useCustomerSearch(search);
  return <PartySelect type="CUSTOMER" options={(data ?? []).map((c) => ({ id: c.id, label: `${c.customerCode} ${c.customerName}` }))} {...rest} />;
}

function SupplierPick({ search, ...rest }: PickProps) {
  const { data } = useSuppliers(search || undefined);
  return <PartySelect type="SUPPLIER" options={(data ?? []).map((x) => ({ id: x.id, label: `${x.supplierCode} ${x.supplierName}` }))} {...rest} />;
}

function PartySelect({ type, options, value, linked, onChoose }: Omit<PickProps, 'search'> & { type: GroupPartyType; options: PartyOption[] }) {
  const open = options.filter((o) => !linked.has(`${type}-${o.id}`));
  return (
    <label className="space-y-1 text-sm">
      <span className={caption}>{partyLabel(type)}</span>
      <select
        aria-label={`${partyLabel(type)} to link`}
        className={`${selectClass} w-64 max-w-full`}
        value={value}
        onChange={(e) => onChoose(open.find((o) => o.id === e.target.value) ?? null)}
      >
        <option value="">Choose</option>
        {open.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export default CompanyGroupPage;
