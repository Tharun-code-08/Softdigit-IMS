import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { useConfirm } from '@/hooks/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBankAccounts } from '@/hooks/accounting/use-banking';
import {
  type BankGuarantee,
  type BankGuaranteeInput,
  type GuaranteeFilters,
  type GuaranteeKind,
  type GuaranteeStatus,
  useBankGuarantees,
  useCloseBankGuarantee,
  useCreateBankGuarantee,
  useUpdateBankGuarantee,
} from '@/hooks/accounting/use-bank-guarantees';
import { useCustomers } from '@/hooks/use-customers';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day, masked, money } from './banking-format';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3 align-top';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const STATUSES: { value: GuaranteeStatus | 'ALL'; label: string }[] = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'RELEASED', label: 'Released' },
  { value: 'INVOKED', label: 'Invoked' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'ALL', label: 'All' },
];

/** Where a guarantee stands, in words. */
function standing(g: BankGuarantee): { text: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  switch (g.state) {
    case 'EXPIRING':
      return { text: g.daysToExpiry === 0 ? 'Expires today' : `Expires in ${plural(g.daysToExpiry ?? 0, 'day')}`, tone: 'warn' };
    case 'CLAIM_PERIOD':
      return { text: `Expired; claims until ${day(g.claimExpiryDate)}`, tone: 'warn' };
    case 'EXPIRED':
      return { text: `Expired ${plural(-(g.daysToExpiry ?? 0), 'day')} ago; release it`, tone: 'bad' };
    case 'RELEASED':
      return { text: `Released ${day(g.closedOn)}`, tone: 'muted' };
    case 'INVOKED':
      return { text: `Invoked ${day(g.closedOn)}`, tone: 'bad' };
    case 'CANCELLED':
      return { text: `Cancelled ${day(g.closedOn)}`, tone: 'muted' };
    default:
      return { text: `Active, ${plural(g.daysToExpiry ?? 0, 'day')} left`, tone: 'ok' };
  }
}
const TONE = { ok: 'text-emerald-700 dark:text-emerald-300', warn: 'text-amber-700 dark:text-amber-300', bad: 'text-red-700 dark:text-red-300', muted: 'text-muted-foreground' } as const;

/**
 * The bank guarantee register (accounting roadmap 5.2c): guarantees given (issued by your bank for a customer, a
 * supplier, a tender) and received (in your favour), with their validity, claim period and margin money; which expire
 * soon or have lapsed; released, invoked or cancelled. A register only: margin money and charges go in as journals.
 */
export function BankGuaranteesPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const [filters, setFilters] = useState<GuaranteeFilters>({ status: 'ACTIVE' });
  const guaranteesQuery = useBankGuarantees(filters);
  const { data } = guaranteesQuery;
  const [editing, setEditing] = useState<BankGuarantee | 'new' | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader title="Bank guarantees" description="Guarantees given and received, and when each runs out">
        <Button asChild variant="outline">
          <Link to="/accounting/banking">Bank accounts</Link>
        </Button>
        {canEdit && editing === null ? <Button onClick={() => setEditing('new')}>Record a guarantee</Button> : null}
      </PageHeader>
      {data ? (
        <div className="grid gap-3 md:grid-cols-2" data-testid="guarantee-summary">
          {(['given', 'received'] as const).map((side) => {
            const s = data.summary[side];
            return (
              <div key={side} className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm font-medium">{side === 'given' ? 'Given' : 'Received'}</p>
                <p className="text-2xl font-semibold tabular-nums">{formatMoney(Number(s.activeAmount))}</p>
                <p className="text-xs text-muted-foreground">
                  {plural(s.active, 'active guarantee')}
                  {s.expiring ? ` · ${s.expiring} expiring within 30 days` : ''}
                  {s.lapsed ? ` · ${s.lapsed} expired, not yet released` : ''}
                  {side === 'given' && Number(s.marginMoney) ? ` · margin money ${money(s.marginMoney)}` : ''}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      {canEdit && editing !== null ? <GuaranteeForm key={editing === 'new' ? 'new' : editing.id} guarantee={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
      <section className={section} aria-labelledby="guarantees-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="guarantees-heading" className="font-semibold">
            Register
          </h2>
          <div className="m-filters flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className={caption}>Kind</span>
              <ChoiceSelect
                aria-label="Kind"
                className="w-36"
                emptyLabel="Both"
                value={filters.kind ?? ''}
                onValueChange={(next) => setFilters((f) => ({ ...f, kind: (next || undefined) as GuaranteeKind | undefined }))}
                options={[{ value: 'GIVEN', label: 'Given' }, { value: 'RECEIVED', label: 'Received' }]}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Status</span>
              <ChoiceSelect
                aria-label="Status"
                className="w-36"
                value={filters.status ?? 'ALL'}
                onValueChange={(next) => setFilters((f) => ({ ...f, status: next as GuaranteeStatus | 'ALL' }))}
                options={STATUSES}
              />
            </label>
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={Boolean(filters.expiringWithinDays)} onChange={(e) => setFilters((f) => ({ ...f, expiringWithinDays: e.target.checked ? 30 : undefined }))} />
              Expiring within 30 days
            </label>
          </div>
        </div>
        <QueryState query={guaranteesQuery} what="guarantees" isEmpty={(d) => d.rows.length === 0} emptyTitle="No guarantees here">
          {(d) => <Register rows={d.rows} canEdit={canEdit} onEdit={setEditing} />}
        </QueryState>
      </section>
    </div>
  );
}

function Register({ rows, canEdit, onEdit }: { rows: BankGuarantee[]; canEdit: boolean; onEdit: (g: BankGuarantee) => void }) {
  const close = useCloseBankGuarantee();
  const { confirm, confirmDialog } = useConfirm();
  const onClose = async (g: BankGuarantee, action: 'release' | 'invoke' | 'cancel') => {
    const verb = action === 'release' ? 'Release' : action === 'invoke' ? 'Record as invoked' : 'Cancel';
    const ok = await confirm({
      title: `${verb} guarantee ${g.guaranteeNumber}?`,
      confirmLabel: action === 'release' ? 'Release guarantee' : action === 'invoke' ? 'Record as invoked' : 'Cancel guarantee',
      cancelLabel: action === 'cancel' ? 'Keep guarantee' : undefined,
      variant: action === 'release' ? 'default' : 'destructive',
    });
    if (!ok) return;
    close.mutate({ id: g.id, action }, { onSuccess: () => toast.success(`Guarantee ${g.guaranteeNumber} ${action === 'release' ? 'released' : action === 'invoke' ? 'invoked' : 'cancelled'}`), onError: fail('Could not close the guarantee') });
  };
  return (
    <div className="overflow-x-auto">
      {confirmDialog}
      <table className="w-full min-w-[60rem] text-sm" data-testid="guarantees">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Guarantee</th>
            <th className={th}>Bank</th>
            <th className={th}>For</th>
            <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
            <th className={th}>Valid</th>
            <th data-mobile-cell="status" className={th}>Standing</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
            const s = standing(g);
            return (
              <tr key={g.id} className="border-b border-border/60 last:border-0" data-testid={`guarantee-${g.id}`}>
                <td className={td}>
                  <div className="font-medium">{g.guaranteeNumber}</div>
                  <div className="text-xs text-muted-foreground">{g.kind === 'GIVEN' ? 'Given' : 'Received'}</div>
                </td>
                <td className={td}>
                  {g.bankName}
                  {g.bankAccount ? <div className="text-xs text-muted-foreground">{masked(g.bankAccount.accountNumber)}</div> : null}
                </td>
                <td className={td}>
                  {g.beneficiary}
                  {g.partyName && g.partyName !== g.beneficiary ? <div className="text-xs text-muted-foreground">{g.partyName}</div> : null}
                  {g.purpose ? <div className="max-w-[18rem] truncate max-md:whitespace-normal text-xs text-muted-foreground" title={g.purpose}>{g.purpose}</div> : null}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>
                  {money(g.amount)}
                  {Number(g.marginMoney) ? <div className="text-xs text-muted-foreground">margin {money(g.marginMoney)}</div> : null}
                </td>
                <td className={cn(td, 'whitespace-nowrap')}>
                  {day(g.issueDate)} – {day(g.expiryDate)}
                </td>
                <td className={cn(td, 'text-xs', TONE[s.tone])}>{s.text}</td>
                <td className="py-1.5 text-right align-top whitespace-nowrap">
                  {canEdit && g.status === 'ACTIVE' ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => onEdit(g)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" disabled={close.isPending} onClick={() => void onClose(g, 'release')}>
                        Release
                      </Button>
                      <Button size="sm" variant="ghost" disabled={close.isPending} onClick={() => void onClose(g, 'invoke')}>
                        Invoked
                      </Button>
                      <Button size="sm" variant="ghost" disabled={close.isPending} onClick={() => void onClose(g, 'cancel')}>
                        Cancel
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type Draft = {
  kind: GuaranteeKind;
  guaranteeNumber: string;
  bankAccountId: string;
  bankName: string;
  branch: string;
  partyType: '' | 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  beneficiary: string;
  purpose: string;
  amount: string;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate: string;
  marginMoney: string;
  charges: string;
  fixedDepositNumber: string;
  notes: string;
};
const draftFrom = (g: BankGuarantee | null): Draft => ({
  kind: g?.kind ?? 'GIVEN',
  guaranteeNumber: g?.guaranteeNumber ?? '',
  bankAccountId: g?.bankAccountId ?? '',
  bankName: g?.bankName ?? '',
  branch: g?.branch ?? '',
  partyType: g?.partyType ?? '',
  partyId: g?.partyId ?? '',
  beneficiary: g?.beneficiary ?? '',
  purpose: g?.purpose ?? '',
  amount: g?.amount ?? '',
  issueDate: g?.issueDate ?? '',
  expiryDate: g?.expiryDate ?? '',
  claimExpiryDate: g?.claimExpiryDate ?? '',
  marginMoney: g && Number(g.marginMoney) ? g.marginMoney : '',
  charges: g && Number(g.charges) ? g.charges : '',
  fixedDepositNumber: g?.fixedDepositNumber ?? '',
  notes: g?.notes ?? '',
});

function GuaranteeForm({ guarantee, onDone }: { guarantee: BankGuarantee | null; onDone: () => void }) {
  const create = useCreateBankGuarantee();
  const update = useUpdateBankGuarantee();
  const { data: accounts = [] } = useBankAccounts();
  const { data: customers = [] } = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers = [] } = useSuppliers(undefined, undefined, { fetchAll: true });
  const [d, setD] = useState<Draft>(() => draftFrom(guarantee));
  const setValue = (key: keyof Draft) => (value: string) => setD((p) => ({ ...p, [key]: value }));
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setValue(key)(e.target.value);
  const parties = d.partyType === 'CUSTOMER' ? customers.map((c) => ({ id: c.id, name: c.customerName })) : d.partyType === 'SUPPLIER' ? suppliers.map((s) => ({ id: s.id, name: s.supplierName })) : [];
  const onParty = (partyId: string) => {
    const name = parties.find((p) => p.id === partyId)?.name ?? '';
    // A guarantee given is usually in the party's favour.
    setD((p) => ({ ...p, partyId, beneficiary: p.kind === 'GIVEN' && (!p.beneficiary || parties.some((x) => x.name === p.beneficiary)) ? name : p.beneficiary }));
  };
  const problem = !d.guaranteeNumber.trim()
    ? 'Give the guarantee number.'
    : !(Number(d.amount) > 0)
      ? 'Give the amount.'
      : !d.issueDate || !d.expiryDate
        ? 'Give the issue and expiry dates.'
        : d.expiryDate < d.issueDate
          ? 'It expires before it is issued.'
          : d.claimExpiryDate && d.claimExpiryDate < d.expiryDate
            ? 'The claim period ends before it expires.'
            : !d.beneficiary.trim()
              ? 'Say who it is in favour of.'
              : !d.bankAccountId && !d.bankName.trim()
                ? 'Give the issuing bank.'
                : d.partyType && !d.partyId
                  ? 'Choose the party.'
                  : null;
  const toInput = (): BankGuaranteeInput => ({
    kind: d.kind,
    guaranteeNumber: d.guaranteeNumber.trim(),
    bankAccountId: d.kind === 'GIVEN' && d.bankAccountId ? d.bankAccountId : null,
    ...(d.bankName.trim() ? { bankName: d.bankName.trim() } : {}),
    ...(d.branch.trim() ? { branch: d.branch.trim() } : {}),
    partyType: d.partyType || null,
    partyId: d.partyType ? d.partyId : null,
    beneficiary: d.beneficiary.trim(),
    ...(d.purpose.trim() ? { purpose: d.purpose.trim() } : {}),
    amount: Number(d.amount),
    issueDate: d.issueDate,
    expiryDate: d.expiryDate,
    claimExpiryDate: d.claimExpiryDate || null,
    marginMoney: Number(d.marginMoney) || 0,
    charges: Number(d.charges) || 0,
    ...(d.fixedDepositNumber.trim() ? { fixedDepositNumber: d.fixedDepositNumber.trim() } : {}),
    ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
  });
  const onSave = () => {
    const done = {
      onSuccess: () => {
        toast.success(guarantee ? 'Guarantee saved' : 'Guarantee recorded');
        onDone();
      },
      onError: fail('Could not save the guarantee'),
    };
    if (guarantee) {
      const { kind: _kind, ...rest } = toInput();
      update.mutate({ id: guarantee.id, ...rest }, done);
    } else {
      create.mutate(toInput(), done);
    }
  };
  return (
    <section className={section} aria-labelledby="guarantee-form-heading" data-testid="guarantee-form">
      <h2 id="guarantee-form-heading" className="font-semibold">
        {guarantee ? `Edit guarantee ${guarantee.guaranteeNumber}` : 'Record a bank guarantee'}
      </h2>
      <div className="m-fields grid gap-3 md:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Kind</span>
          <ChoiceSelect
            aria-label="Guarantee kind"
            disabled={Boolean(guarantee)}
            value={d.kind}
            onValueChange={setValue('kind')}
            options={[{ value: 'GIVEN', label: 'Given (issued by your bank)' }, { value: 'RECEIVED', label: 'Received (in your favour)' }]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Guarantee number</span>
          <Input aria-label="Guarantee number" maxLength={50} value={d.guaranteeNumber} onChange={set('guaranteeNumber')} />
        </label>
        {d.kind === 'GIVEN' ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Your bank account</span>
            <ChoiceSelect
              aria-label="Guarantee bank account"
              emptyLabel="Another bank"
              value={d.bankAccountId}
              onValueChange={setValue('bankAccountId')}
              options={accounts.map((a) => ({ value: a.id, label: `${a.bankName} ${masked(a.accountNumber)}` }))}
            />
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Issuing bank{d.kind === 'GIVEN' && d.bankAccountId ? ' (optional)' : ''}</span>
          <Input aria-label="Issuing bank" maxLength={100} value={d.bankName} onChange={set('bankName')} placeholder={d.kind === 'GIVEN' && d.bankAccountId ? "The bank account's bank" : ''} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Branch (optional)</span>
          <Input aria-label="Branch" maxLength={100} value={d.branch} onChange={set('branch')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Concerns</span>
          <ChoiceSelect
            aria-label="Party kind"
            emptyLabel="No customer or supplier"
            value={d.partyType}
            onValueChange={(next) => setD((p) => ({ ...p, partyType: next as Draft['partyType'], partyId: '' }))}
            options={[{ value: 'CUSTOMER', label: 'A customer' }, { value: 'SUPPLIER', label: 'A supplier' }]}
          />
        </label>
        {d.partyType ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>{d.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}</span>
            <ChoiceSelect
              aria-label="Party"
              search={d.partyType === 'SUPPLIER' ? 'suppliers' : 'customers'}
              emptyLabel="Choose…"
              value={d.partyId}
              onValueChange={onParty}
              options={parties.map((p) => ({ value: p.id, label: p.name }))}
            />
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>In favour of</span>
          <Input aria-label="Beneficiary" maxLength={150} value={d.beneficiary} onChange={set('beneficiary')} />
        </label>
        <label className="space-y-1 text-sm md:col-span-2">
          <span className={caption}>Purpose (optional)</span>
          <Input aria-label="Purpose" maxLength={300} value={d.purpose} onChange={set('purpose')} placeholder="Performance guarantee for PO-2026-00012" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Amount</span>
          <Input aria-label="Guarantee amount" type="number" min={0} step="0.01" value={d.amount} onChange={set('amount')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Issued on</span>
          <Input aria-label="Issued on" type="date" value={d.issueDate} onChange={set('issueDate')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Expires on</span>
          <Input aria-label="Expires on" type="date" value={d.expiryDate} onChange={set('expiryDate')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Claims until (optional)</span>
          <Input aria-label="Claims until" type="date" value={d.claimExpiryDate} onChange={set('claimExpiryDate')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Margin money (optional)</span>
          <Input aria-label="Margin money" type="number" min={0} step="0.01" value={d.marginMoney} onChange={set('marginMoney')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Charges (optional)</span>
          <Input aria-label="Charges" type="number" min={0} step="0.01" value={d.charges} onChange={set('charges')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Fixed deposit number (optional)</span>
          <Input aria-label="Fixed deposit number" maxLength={50} value={d.fixedDepositNumber} onChange={set('fixedDepositNumber')} />
        </label>
        <label className="space-y-1 text-sm md:col-span-4">
          <span className={caption}>Notes (optional)</span>
          <Input aria-label="Notes" maxLength={1000} value={d.notes} onChange={set('notes')} />
        </label>
      </div>
      <div className="m-sticky-actions flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {guarantee ? 'Save guarantee' : 'Record guarantee'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {problem && (d.guaranteeNumber || d.amount) ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
      <p className="text-xs text-muted-foreground">The register posts nothing: record margin money and bank charges as journals.</p>
    </section>
  );
}

export default BankGuaranteesPage;
