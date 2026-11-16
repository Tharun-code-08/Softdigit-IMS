import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type GlAccount, useCreateGlAccount, useUpdateGlAccount } from '@/hooks/accounting/use-accounting-status';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { journalSelectClass } from './JournalLinesEditor';

type Root = GlAccount['rootType'];

/** The account types that fit under each root type, the usual one first. */
export const TYPES_BY_ROOT: Record<Root, string[]> = {
  ASSET: ['', 'BANK', 'CASH', 'RECEIVABLE', 'STOCK', 'FIXED_ASSET', 'ACCUMULATED_DEPRECIATION', 'CAPITAL_WORK_IN_PROGRESS', 'TAX', 'TEMPORARY'],
  LIABILITY: ['', 'PAYABLE', 'TAX', 'STOCK_RECEIVED_NOT_BILLED', 'ASSET_RECEIVED_NOT_BILLED'],
  EQUITY: ['EQUITY', '', 'TEMPORARY'],
  INCOME: ['INCOME_ACCOUNT', '', 'ROUND_OFF'],
  EXPENSE: ['EXPENSE_ACCOUNT', 'CHARGEABLE', 'COST_OF_GOODS_SOLD', 'DEPRECIATION', 'STOCK_ADJUSTMENT', 'EXPENSES_INCLUDED_IN_VALUATION', 'ROUND_OFF', ''],
};

export function accountTypeLabel(type: string): string {
  if (!type) return 'No particular type';
  return type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' ');
}

/** The next free numeric code under a group: one more than the highest numeric code among its accounts, else the group's code + 1. */
export function suggestCode(accounts: GlAccount[], group: GlAccount): string {
  const used = new Set(accounts.map((a) => a.code));
  const numeric = accounts.filter((a) => a.parentId === group.id && /^\d+$/.test(a.code)).map((a) => Number(a.code));
  let next = numeric.length ? Math.max(...numeric) + 1 : /^\d+$/.test(group.code) ? Number(group.code) + 1 : NaN;
  if (Number.isNaN(next)) return '';
  while (used.has(String(next))) next += 1;
  return String(next);
}

const caption = 'block text-xs font-medium text-muted-foreground';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

/** Add an account or group under a group of the chart. */
export function NewAccountForm({ accounts, onDone }: { accounts: GlAccount[]; onDone: () => void }) {
  const groups = accounts.filter((a) => a.isGroup && a.isActive);
  const create = useCreateGlAccount();
  const [parentId, setParentId] = useState('');
  const [isGroup, setIsGroup] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState('');
  const parent = groups.find((g) => g.id === parentId);

  const onParent = (id: string) => {
    setParentId(id);
    const group = groups.find((g) => g.id === id);
    if (!group) return;
    if (!code.trim()) setCode(suggestCode(accounts, group));
    setAccountType(TYPES_BY_ROOT[group.rootType][0]);
  };
  const onSave = () =>
    create.mutate(
      { parentId, code: code.trim(), name: name.trim(), ...(isGroup ? { isGroup: true } : accountType ? { accountType } : {}) },
      {
        onSuccess: (created) => {
          toast.success(`${created.code} ${created.name} added`);
          onDone();
        },
        onError: fail('Could not add the account'),
      },
    );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="New account" data-testid="new-account">
      <div>
        <h2 className="font-semibold">New account</h2>
        <p className="text-xs text-muted-foreground">It goes under a group and takes the group’s kind (asset, liability, equity, income or expense). A group holds accounts and is never posted to.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Under the group</span>
          <select aria-label="Group" className={cn(journalSelectClass, 'w-72')} value={parentId} onChange={(e) => onParent(e.target.value)}>
            <option value="">Choose…</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.code} {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Code</span>
          <Input aria-label="Account code" className="w-28" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Account name" className="w-64" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!isGroup && parent ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Type</span>
            <select aria-label="Account type" className={cn(journalSelectClass, 'w-56')} value={accountType} onChange={(e) => setAccountType(e.target.value)}>
              {TYPES_BY_ROOT[parent.rootType].map((t) => (
                <option key={t || 'none'} value={t}>
                  {accountTypeLabel(t)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} />
          A group, to hold accounts
        </label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={!parentId || !code.trim() || !name.trim() || create.isPending}>
          Add {isGroup ? 'group' : 'account'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

/** Rename, recode, freeze or deactivate an account. */
export function EditAccountForm({ account, onDone }: { account: GlAccount; onDone: () => void }) {
  const update = useUpdateGlAccount();
  const [code, setCode] = useState(account.code);
  const [name, setName] = useState(account.name);
  const [isFrozen, setIsFrozen] = useState(account.isFrozen);
  const [isActive, setIsActive] = useState(account.isActive);
  const changes = {
    ...(code.trim() !== account.code ? { code: code.trim() } : {}),
    ...(name.trim() !== account.name ? { name: name.trim() } : {}),
    ...(isFrozen !== account.isFrozen ? { isFrozen } : {}),
    ...(isActive !== account.isActive ? { isActive } : {}),
  };
  const onSave = () =>
    update.mutate(
      { id: account.id, ...changes },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.code} ${saved.name} saved`);
          onDone();
        },
        onError: fail('Could not save the account'),
      },
    );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={`Edit ${account.code} ${account.name}`} data-testid="edit-account">
      <div>
        <h2 className="font-semibold">
          Edit {account.code} {account.name}
        </h2>
        <p className="text-xs text-muted-foreground">
          {account.isGroup ? 'A group' : accountTypeLabel(account.accountType ?? '')}. A frozen account takes no new postings; an inactive one is hidden from the pickers.
          {account.templateKey ? ' The books post to this account by themselves, so it cannot be made inactive while they are active.' : ''}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Code</span>
          <Input aria-label="Account code" className="w-28" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Account name" className="w-64" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!account.isGroup ? (
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={isFrozen} onChange={(e) => setIsFrozen(e.target.checked)} />
            Frozen
          </label>
        ) : null}
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          Active
        </label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={!Object.keys(changes).length || !code.trim() || !name.trim() || update.isPending}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}
