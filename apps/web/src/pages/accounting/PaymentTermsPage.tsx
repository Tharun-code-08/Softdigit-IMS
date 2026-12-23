import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus, useUpdateBooksSettings } from '@/hooks/accounting/use-accounting-status';
import {
  describeTerms,
  type DueBasis,
  DUE_BASIS_LABEL,
  type PaymentTerms,
  portionTotal,
  useAddDefaultTerms,
  useAssignTerms,
  usePaymentTerms,
  useSaveTerms,
  useTermsAssignments,
} from '@/hooks/accounting/use-payment-terms';
import { useCustomers } from '@/hooks/use-customers';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

type Line = { description: string; portionPercent: string; dueBasis: DueBasis; creditDays: string };
const blankLine = (): Line => ({ description: '', portionPercent: '100', dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: '30' });
const caption = 'block text-xs font-medium text-muted-foreground';

/** Payment terms: the templates, the company defaults, and customers' and suppliers' own defaults. */
export function PaymentTermsPage() {
  const user = useAuthStore((s) => s.user);
  const canConfigure = hasPermission(user, 'accounting:close');
  const canAssign = hasPermission(user, 'accounting:post');
  const { data: terms, isLoading, isError } = usePaymentTerms();
  const addDefaults = useAddDefaultTerms();
  const [editing, setEditing] = useState<PaymentTerms | 'new' | null>(null);
  const active = (terms ?? []).filter((t) => t.isActive);

  return (
    <div className="space-y-6">
      <PageHeader title="Payment terms" description="When invoices and bills fall due: in one go or in instalments">
        {canConfigure ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={addDefaults.isPending}
              onClick={() =>
                addDefaults.mutate(undefined, {
                  onSuccess: (r) => toast.success(r.added ? `Added ${r.added} starting terms` : 'You already have all the starting terms'),
                  onError: (e) => toast.error(getApiErrorMessage(e, 'Could not add the starting terms')),
                })
              }
            >
              Add starting terms
            </Button>
            <Button onClick={() => setEditing('new')}>New terms</Button>
          </div>
        ) : null}
      </PageHeader>

      {editing ? <TermsEditor terms={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the payment terms. Set up the books first.
        </p>
      ) : isLoading ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading payment terms" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[36rem] text-sm" data-testid="terms-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th data-mobile-cell="wide" className="px-4 py-2 font-medium">Falls due</th>
                <th className="px-4 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {(terms ?? []).length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">
                    No payment terms yet.
                  </td>
                </tr>
              ) : (
                (terms ?? []).map((t) => (
                  <tr key={t.id} className={cn('border-b border-border/60 last:border-0', !t.isActive && 'text-muted-foreground')}>
                    <td className="px-4 py-2 font-medium">
                      {t.name}
                      {!t.isActive ? <span className="ml-2 text-xs font-normal">(not in use)</span> : null}
                    </td>
                    <td className="px-4 py-2">{describeTerms(t.items)}</td>
                    <td className="px-4 py-2 text-right">
                      {canConfigure ? (
                        <Button aria-label={`Edit ${t.name}`} size="sm" variant="ghost" onClick={() => setEditing(t)}>
                          Edit
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <CompanyDefaults terms={active} canEdit={canConfigure} />
      <PartyDefaults terms={active} canEdit={canAssign} />
    </div>
  );
}

function TermsEditor({ terms, onDone }: { terms: PaymentTerms | null; onDone: () => void }) {
  const [name, setName] = useState(terms?.name ?? '');
  const [isActive, setIsActive] = useState(terms?.isActive ?? true);
  const [lines, setLines] = useState<Line[]>(
    terms?.items.map((i) => ({ description: i.description ?? '', portionPercent: String(Number(i.portionPercent)), dueBasis: i.dueBasis, creditDays: String(i.creditDays) })) ?? [blankLine()],
  );
  const save = useSaveTerms();
  const total = portionTotal(lines.map((l) => Number(l.portionPercent)));
  const set = (index: number, patch: Partial<Line>) => setLines((cur) => cur.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  const valid = name.trim().length > 0 && total === 100 && lines.every((l) => Number(l.portionPercent) > 0 && /^\d+$/.test(l.creditDays));

  const onSave = () =>
    save.mutate(
      {
        id: terms?.id,
        input: {
          name: name.trim(),
          isActive,
          items: lines.map((l) => ({ description: l.description.trim() || undefined, portionPercent: Number(l.portionPercent), dueBasis: l.dueBasis, creditDays: Number(l.creditDays) })),
        },
      },
      {
        onSuccess: () => {
          toast.success(terms ? 'Payment terms saved' : 'Payment terms added');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the payment terms')),
      },
    );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={terms ? `Edit ${terms.name}` : 'New payment terms'} data-testid="terms-editor">
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Terms name" className="w-64" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          In use
        </label>
      </div>
      <div className="space-y-2">
        {lines.map((line, i) => (
          <div key={i} className="m-fields flex flex-wrap items-end gap-2 max-md:rounded-xl max-md:border max-md:border-border max-md:p-3" data-testid={`terms-line-${i}`}>
            <label className="space-y-1 text-sm">
              <span className={caption}>Portion %</span>
              <Input aria-label={`Line ${i + 1} portion`} inputMode="decimal" className="w-24" value={line.portionPercent} onChange={onAmount((portionPercent) => set(i, { portionPercent }))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Days</span>
              <Input aria-label={`Line ${i + 1} days`} inputMode="numeric" className="w-20" value={line.creditDays} onChange={(e) => set(i, { creditDays: e.target.value.replace(/\D/g, '') })} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Counted from</span>
              <ChoiceSelect
                aria-label={`Line ${i + 1} counted from`}
                className="w-52"
                value={line.dueBasis}
                onValueChange={(next) => set(i, { dueBasis: next as DueBasis })}
                options={(Object.keys(DUE_BASIS_LABEL) as DueBasis[]).map((b) => ({ value: b, label: b === 'DAYS_AFTER_DOCUMENT' ? 'the document date' : 'the end of its month' }))}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Label (optional)</span>
              <Input aria-label={`Line ${i + 1} label`} className="w-40" value={line.description} maxLength={100} onChange={(e) => set(i, { description: e.target.value })} />
            </label>
            {lines.length > 1 ? (
              <Button aria-label={`Remove instalment ${i + 1}`} className="m-half" size="sm" variant="ghost" onClick={() => setLines((cur) => cur.filter((_, j) => j !== i))}>
                Remove
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={() => setLines((cur) => [...cur, { ...blankLine(), portionPercent: String(Math.max(0, portionTotal([100, -total]))) }])}>
          Add instalment
        </Button>
        <span className={cn('text-sm', total === 100 ? 'text-muted-foreground' : 'text-destructive')} data-testid="terms-total">
          Portions add up to {total}%{total === 100 ? '' : ' — they must add up to 100%'}
        </span>
      </div>
      <div className="m-sticky-actions flex gap-2">
        <Button onClick={onSave} disabled={!valid || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save terms'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

function CompanyDefaults({ terms, canEdit }: { terms: PaymentTerms[]; canEdit: boolean }) {
  const { data: status } = useAccountingStatus();
  const update = useUpdateBooksSettings();
  const [customer, setCustomer] = useState<string | null>(null);
  const [supplier, setSupplier] = useState<string | null>(null);
  if (!status) return null;
  const currentCustomer = customer ?? status.defaultCustomerTermsId ?? '';
  const currentSupplier = supplier ?? status.defaultSupplierTermsId ?? '';
  const changed = currentCustomer !== (status.defaultCustomerTermsId ?? '') || currentSupplier !== (status.defaultSupplierTermsId ?? '');

  const save = () =>
    update.mutate(
      { defaultCustomerTermsId: currentCustomer || null, defaultSupplierTermsId: currentSupplier || null },
      {
        onSuccess: () => {
          toast.success('Default terms saved');
          setCustomer(null);
          setSupplier(null);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the default terms')),
      },
    );

  const picker = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="space-y-1 text-sm">
      <span className={caption}>{label}</span>
      <ChoiceSelect
        aria-label={label}
        className="w-64"
        emptyLabel="No default (due when entered)"
        disabled={!canEdit}
        value={value}
        onValueChange={(next) => onChange(next)}
        options={terms.map((t) => ({ value: t.id, label: t.name }))}
      />
    </label>
  );

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="company-terms-heading">
      <h2 id="company-terms-heading" className="font-semibold">
        Company defaults
      </h2>
      <p className="text-sm text-muted-foreground">Used when neither the document nor its customer or supplier names terms.</p>
      <div className="m-fields mt-3 flex flex-wrap items-end gap-3">
        {picker('Invoices to customers', currentCustomer, setCustomer)}
        {picker('Bills from suppliers', currentSupplier, setSupplier)}
        {canEdit ? (
          <Button size="sm" onClick={save} disabled={!changed || update.isPending}>
            Save
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function PartyDefaults({ terms, canEdit }: { terms: PaymentTerms[]; canEdit: boolean }) {
  const [partyType, setPartyType] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [partyId, setPartyId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const customers = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers } = useSuppliers(undefined, undefined, { fetchAll: true });
  const { data: assignments } = useTermsAssignments();
  const assign = useAssignTerms();
  const parties = partyType === 'CUSTOMER' ? (customers.data ?? []).map((c) => ({ id: c.id, name: c.customerName })) : (suppliers ?? []).map((s) => ({ id: s.id, name: s.supplierName }));

  const save = (input: { partyType: 'CUSTOMER' | 'SUPPLIER'; partyId: string; paymentTermsTemplateId: string | null }, done?: () => void) =>
    assign.mutate(input, {
      onSuccess: () => {
        toast.success(input.paymentTermsTemplateId ? 'Default terms set' : 'Default terms removed');
        done?.();
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not set the default terms')),
    });

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="party-terms-heading">
      <h2 id="party-terms-heading" className="font-semibold">
        Customer and supplier defaults
      </h2>
      <p className="text-sm text-muted-foreground">Their documents get these terms unless another is chosen on the document.</p>
      {canEdit ? (
        <div className="m-fields mt-3 flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className={caption}>For</span>
            <ChoiceSelect
              aria-label="Party type"
              className="w-36"
              value={partyType}
              onValueChange={(next) => {
                setPartyType(next as 'CUSTOMER' | 'SUPPLIER');
                setPartyId('');
              }}
              options={[{ value: 'CUSTOMER', label: 'Customer' }, { value: 'SUPPLIER', label: 'Supplier' }]}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>{partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}</span>
            <ChoiceSelect
              aria-label="Party"
              className="w-60"
              emptyLabel="Choose…"
              value={partyId}
              onValueChange={(next) => setPartyId(next)}
              options={parties.map((p) => ({ value: p.id, label: p.name }))}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Terms</span>
            <ChoiceSelect
              aria-label="Terms for the party"
              className="w-60"
              emptyLabel="Choose…"
              value={templateId}
              onValueChange={(next) => setTemplateId(next)}
              options={terms.map((t) => ({ value: t.id, label: t.name }))}
            />
          </label>
          <Button size="sm" disabled={!partyId || !templateId || assign.isPending} onClick={() => save({ partyType, partyId, paymentTermsTemplateId: templateId }, () => setPartyId(''))}>
            Set default
          </Button>
        </div>
      ) : null}
      {(assignments ?? []).length ? (
        <table className="mt-4 w-full text-sm" data-testid="terms-assignments">
          <tbody>
            {(assignments ?? []).map((a) => (
              <tr key={`${a.partyType}-${a.partyId}`} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 pr-3 text-xs text-muted-foreground">{a.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}</td>
                <td className="py-1.5 pr-3">{a.partyName}</td>
                <td className="py-1.5 pr-3">{a.template.name}</td>
                <td className="py-1.5 text-right">
                  {canEdit ? (
                    <Button aria-label={`Remove terms of ${a.partyName}`} size="sm" variant="ghost" disabled={assign.isPending} onClick={() => save({ partyType: a.partyType, partyId: a.partyId, paymentTermsTemplateId: null })}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <EmptyState compact className="mt-3" title="No customer or supplier has terms of their own yet." />
      )}
    </section>
  );
}

export default PaymentTermsPage;
