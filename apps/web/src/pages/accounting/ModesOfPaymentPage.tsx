import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { type ModeOfPayment, type ModeType, useModesOfPayment, useSaveMode } from '@/hooks/accounting/use-payment-terms';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { selectClass } from './StatementTable';

const TYPE_LABEL: Record<ModeType, string> = { CASH: 'Cash', BANK: 'Bank', GENERAL: 'Other' };
const caption = 'block text-xs font-medium text-muted-foreground';

/** Modes of payment: each method name (as typed on receipts and payments) and the account money moves through. */
export function ModesOfPaymentPage() {
  const canConfigure = hasPermission(useAuthStore((s) => s.user), 'accounting:close');
  const { data: modes, isLoading, isError } = useModesOfPayment();
  const [editing, setEditing] = useState<ModeOfPayment | 'new' | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader title="Modes of payment" description="Receipts and payments made with a mode's name post to its account; any other method uses Cash or the first bank account">
        {canConfigure ? <Button onClick={() => setEditing('new')}>New mode</Button> : null}
      </PageHeader>

      {editing ? <ModeEditor mode={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the modes of payment. Set up the books first.
        </p>
      ) : isLoading ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading modes of payment" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[32rem] text-sm" data-testid="modes-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Kind</th>
                <th className="px-4 py-2 font-medium">Account</th>
                <th className="px-4 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {(modes ?? []).map((m) => (
                <tr key={m.id} className={cn('border-b border-border/60 last:border-0', !m.isActive && 'text-muted-foreground')}>
                  <td className="px-4 py-2 font-medium">
                    {m.name}
                    {!m.isActive ? <span className="ml-2 text-xs font-normal">(not in use)</span> : null}
                  </td>
                  <td className="px-4 py-2">{TYPE_LABEL[m.type]}</td>
                  <td className="px-4 py-2">{m.account ? `${m.account.code} ${m.account.name}` : '—'}</td>
                  <td className="px-4 py-2 text-right">
                    {canConfigure ? (
                      <Button aria-label={`Edit ${m.name}`} size="sm" variant="ghost" onClick={() => setEditing(m)}>
                        Edit
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ModeEditor({ mode, onDone }: { mode: ModeOfPayment | null; onDone: () => void }) {
  const [name, setName] = useState(mode?.name ?? '');
  const [type, setType] = useState<ModeType>(mode?.type ?? 'BANK');
  const [accountId, setAccountId] = useState(mode?.accountId ?? '');
  const [isActive, setIsActive] = useState(mode?.isActive ?? true);
  const { data: accounts } = useGlAccounts();
  const save = useSaveMode();
  const moneyAccounts = useMemo(() => (accounts ?? []).filter((a) => !a.isGroup && a.isActive && (a.accountType === 'CASH' || a.accountType === 'BANK')), [accounts]);

  const onSave = () =>
    save.mutate(
      { id: mode?.id, input: { name: name.trim(), type, accountId: accountId || null, isActive } },
      {
        onSuccess: () => {
          toast.success(mode ? 'Mode of payment saved' : 'Mode of payment added');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the mode of payment')),
      },
    );

  return (
    <section className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4" aria-label={mode ? `Edit ${mode.name}` : 'New mode of payment'}>
      <label className="space-y-1 text-sm">
        <span className={caption}>Name</span>
        <Input aria-label="Mode name" className="w-48" placeholder="UPI, Card, Cheque…" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className={caption}>Kind</span>
        <select aria-label="Mode kind" className={cn(selectClass, 'w-32')} value={type} onChange={(e) => setType(e.target.value as ModeType)}>
          {(Object.keys(TYPE_LABEL) as ModeType[]).map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className={caption}>Account</span>
        <select aria-label="Mode account" className={cn(selectClass, 'w-60')} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">None (Cash or first bank account)</option>
          {moneyAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        In use
      </label>
      <Button onClick={onSave} disabled={!name.trim() || save.isPending}>
        {save.isPending ? 'Saving…' : 'Save'}
      </Button>
      <Button variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </section>
  );
}

export default ModesOfPaymentPage;
