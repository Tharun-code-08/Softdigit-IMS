import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { moneyApi, type TermsChange } from '@/lib/money-api';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import {
  enterpriseApi,
  paiseToRupeesText,
  planName,
  rupeesToPaise,
  type PlanOverride,
  type PlanOverrideInput,
  type PlanOverrideSummary,
} from '@/lib/enterprise-api';
import { day, paise } from '@/lib/lifecycle-api';
import { BankTransferDialog } from './BankTransferDialog';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none';

type LimitRow = { key: string; label: string; limit: number | null; used: number };

function limitRows(data: PlanOverrideSummary): LimitRow[] {
  return [
    { key: 'users', label: 'Users', limit: data.limits.maxUsers, used: data.usage.users },
    { key: 'shops', label: 'Shops and plants', limit: data.limits.maxWarehouses, used: data.usage.warehouses },
    { key: 'skus', label: 'Products (SKUs)', limit: data.limits.maxSkus, used: data.usage.skus },
    { key: 'integrations', label: 'Integrations', limit: data.limits.maxIntegrations, used: data.usage.integrations },
  ];
}

const number = (n: number) => n.toLocaleString('en-IN');

const LIMIT_FIELDS = [
  { key: 'maxUsers', label: 'Users', min: 1, max: 10_000 },
  { key: 'maxShops', label: 'Shops and plants', min: 1, max: 1_000 },
  { key: 'maxSkus', label: 'Products (SKUs)', min: 1, max: 5_000_000 },
  { key: 'maxIntegrations', label: 'Integrations', min: 0, max: 100 },
] as const;
type LimitKey = (typeof LIMIT_FIELDS)[number]['key'];

/** Edit the Enterprise record. An empty box means "as the plan". One request id per dialog. */
function EditDialog({ companyId, override, onClose }: { companyId: string; override: PlanOverride | null; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [label, setLabel] = useState(override?.label ?? '');
  const [limits, setLimits] = useState<Record<LimitKey, string>>({
    maxUsers: override?.maxUsers?.toString() ?? '',
    maxShops: override?.maxShops?.toString() ?? '',
    maxSkus: override?.maxSkus?.toString() ?? '',
    maxIntegrations: override?.maxIntegrations?.toString() ?? '',
  });
  const [price, setPrice] = useState(override?.agreedYearlyPaise != null ? paiseToRupeesText(override.agreedYearlyPaise) : '');
  const [notes, setNotes] = useState(override?.notes ?? '');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const save = useMutation({
    mutationFn: (body: PlanOverrideInput & { reason: string; requestId: string }) => enterpriseApi.set(companyId, body),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['tenant', companyId] });
      toast.show(result.changed ? 'Enterprise record saved' : 'Nothing was different, so nothing changed', 'success');
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setFormError(null);
    const body: PlanOverrideInput = {};
    for (const field of LIMIT_FIELDS) {
      const text = limits[field.key].trim();
      if (!text) continue;
      const value = Number(text);
      if (!/^\d+$/.test(text) || value < field.min || value > field.max) {
        return setFormError(`${field.label}: enter a whole number from ${number(field.min)} to ${number(field.max)}, or leave it empty to follow the plan.`);
      }
      body[field.key] = value;
    }
    if (price.trim()) {
      const paiseValue = rupeesToPaise(price);
      if (paiseValue === null) return setFormError('Agreed yearly price: enter rupees with up to two decimals.');
      if (paiseValue < 100 || paiseValue > 2_000_000_000) return setFormError('Agreed yearly price must be from ₹1 to ₹2,00,00,000 before GST.');
      body.agreedYearlyPaise = paiseValue;
    }
    if (label.trim()) body.label = label.trim();
    if (notes.trim()) body.notes = notes.trim();
    if (Object.keys(body).length === 0) return setFormError('Fill in at least one limit, the price or a label. To go back to the plan, remove the record instead.');
    const why = reason.trim();
    if (why.length < 3) return setFormError('Give a reason (at least 3 characters); it is kept in the audit log.');
    save.mutate({ ...body, reason: why, requestId });
  };

  const error = formError ?? (save.error ? errorMessage(save.error) : null);

  return (
    <Dialog
      title={override ? 'Edit Enterprise record' : 'Set up Enterprise'}
      description="Limits and price on top of the Growth plan. Leave a box empty to follow the plan."
      onClose={onClose}
      busy={save.isPending}
      size="lg"
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Enterprise record">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Label</span> <span className="text-slate-500">(shown instead of the plan name)</span>
          <input className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Growth" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {LIMIT_FIELDS.map((field) => (
            <label key={field.key} className="block space-y-1 text-sm">
              <span className="font-medium">{`Maximum ${field.label.toLowerCase()}`}</span>
              <input
                className={inputClass}
                inputMode="numeric"
                value={limits[field.key]}
                onChange={(e) => setLimits((l) => ({ ...l, [field.key]: e.target.value }))}
                placeholder="As the plan"
                autoComplete="off"
              />
            </label>
          ))}
        </div>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Agreed yearly price, before GST (₹)</span>
          <input className={inputClass} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="As the plan" autoComplete="off" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Notes</span> <span className="text-slate-500">(for the team: what was agreed, and with whom)</span>
          <textarea className={inputClass} rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Reason</span> <span className="text-slate-500">(required, kept in the audit log)</span>
          <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why, and any ticket reference" />
        </label>
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={save.isPending} className={buttonClass('secondary')}>
            Cancel
          </button>
          <button type="submit" disabled={save.isPending} className={buttonClass('primary')}>
            {save.isPending ? 'Saving…' : 'Save record'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDialog({ companyId, onClose }: { companyId: string; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [localError, setLocalError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: (reason: string) => enterpriseApi.remove(companyId, { reason, requestId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tenant', companyId] });
      toast.show('Enterprise record removed', 'success');
      onClose();
    },
  });
  return (
    <ConfirmDialog
      title="Remove the Enterprise record?"
      confirmLabel="Remove record"
      tone="danger"
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference' }}
      busy={remove.isPending}
      error={localError ?? (remove.error ? errorMessage(remove.error) : null)}
      onConfirm={(reason) => {
        if (reason.length < 3) {
          setLocalError('Give a reason of at least 3 characters.');
          return;
        }
        setLocalError(null);
        remove.mutate(reason);
      }}
      onCancel={onClose}
    >
      <p>The workspace goes back to the limits and price of its plan. Invoices already issued are not changed.</p>
    </ConfirmDialog>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900">{children}</dd>
    </div>
  );
}

const TERM_LABELS: [string, string][] = [
  ['label', 'Label'],
  ['maxUsers', 'Users'],
  ['maxShops', 'Plants'],
  ['maxSkus', 'Products'],
  ['maxIntegrations', 'Integrations'],
  ['agreedYearlyPaise', 'Yearly price'],
  ['notes', 'Notes'],
];

function termValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return key === 'label' || key === 'notes' ? '—' : 'as the plan';
  if (key === 'agreedYearlyPaise') return paise(Number(value));
  return typeof value === 'number' ? number(value) : String(value);
}

/** What changed in one terms change: "Users 40 → 60". */
function termsDiff(change: TermsChange): string {
  if (change.change === 'clear') return 'Enterprise record removed';
  const before = change.before ?? {};
  const after = change.after ?? {};
  const parts = TERM_LABELS.filter(([k]) => (before[k] ?? null) !== (after[k] ?? null)).map(([k, label]) =>
    change.before ? `${label} ${termValue(k, before[k])} → ${termValue(k, after[k])}` : `${label} ${termValue(k, after[k])}`,
  );
  return (change.before ? '' : 'Set up: ') + (parts.join('; ') || 'No change to the terms');
}

/** Release 13: every change of the terms, why, who, and how many people at the workspace were told. */
function TermsHistory({ companyId }: { companyId: string }) {
  const history = useQuery({ queryKey: ['tenant', companyId, 'plan-override-history'], queryFn: () => moneyApi.termsHistory(companyId) });
  const columns: Column<TermsChange>[] = [
    { key: 'when', header: 'When', className: 'whitespace-nowrap text-slate-600', cell: (c) => day(c.createdAt) },
    { key: 'what', header: 'Change', cell: (c) => termsDiff(c) },
    { key: 'why', header: 'Reason', className: 'text-slate-600', cell: (c) => c.reason },
    { key: 'who', header: 'By', className: 'text-slate-600', cell: (c) => c.changedByEmail },
    { key: 'told', header: 'Notice', className: 'text-slate-600', cell: (c) => (c.noticeSentTo > 0 ? `Sent to ${c.noticeSentTo}` : 'Not sent') },
  ];
  return (
    <DataTable
      caption="Terms history"
      showCaption
      columns={columns}
      rows={history.data}
      rowKey={(c) => c.id}
      loading={history.isPending}
      error={history.error}
      onRetry={() => void history.refetch()}
      empty="No changes yet. Each change of the terms is kept here, and the workspace is told."
    />
  );
}

/** One tenant's Enterprise record: its own limits, label and agreed price on top of Growth, and bank transfers. */
export function TenantEnterprisePage() {
  const { companyId = '' } = useParams();
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'transfer' | null>(null);
  const query = useQuery({ queryKey: ['tenant', companyId, 'plan-override'], queryFn: () => enterpriseApi.get(companyId) });
  const data = query.data;
  const override = data?.override ?? null;

  const columns: Column<LimitRow>[] = [
    { key: 'what', header: 'What', cell: (r) => r.label },
    { key: 'limit', header: 'Limit in force', numeric: true, cell: (r) => (r.limit === null ? 'No cap' : number(r.limit)) },
    { key: 'used', header: 'In use', numeric: true, cell: (r) => number(r.used) },
    {
      key: 'state',
      header: 'Status',
      cell: (r) =>
        r.limit !== null && r.used > r.limit ? (
          <StatusBadge status="over" tone="danger" label="Over the limit" />
        ) : r.limit !== null && r.used === r.limit ? (
          <StatusBadge status="at" tone="warning" label="At the limit" />
        ) : (
          <span className="text-slate-500">Within the limit</span>
        ),
    },
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        level={2}
        title="Enterprise"
        description="Limits, a label and an agreed yearly price for this workspace, on top of the Growth plan. Also where bank transfers are recorded."
        actions={
          <>
            <button type="button" onClick={() => setDialog('transfer')} className={buttonClass('secondary')}>
              Record bank transfer
            </button>
            {data && (
              <button type="button" onClick={() => setDialog('edit')} className={buttonClass('primary')}>
                {override ? 'Edit record' : 'Set up Enterprise'}
              </button>
            )}
            {override && (
              <button type="button" onClick={() => setDialog('remove')} className={buttonClass('danger')}>
                Remove record
              </button>
            )}
          </>
        }
      />

      <DataTable
        caption="Limits and what the workspace uses"
        showCaption
        columns={columns}
        rows={data ? limitRows(data) : undefined}
        rowKey={(r) => r.key}
        loading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty="No limits."
      />

      {data && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Enterprise record</h3>
            {!override ? (
              <StatusBadge status="none" tone="neutral" label="No record" />
            ) : data.effective ? (
              <StatusBadge status="in-force" tone="success" label="In force" />
            ) : (
              <StatusBadge status="not-in-force" tone="warning" label="Saved, not in force" />
            )}
          </div>
          {override && !data.effective && (
            <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              The record applies to the Growth plan only. This workspace is on {planName(data.plan)}, so the limits and price of {planName(data.plan)} apply until it moves to Growth.
            </p>
          )}
          <dl className="grid gap-3 sm:grid-cols-3">
            <Detail label="Plan">{planName(data.plan)}</Detail>
            {override ? (
              <>
                <Detail label="Label">{override.label ?? '—'}</Detail>
                <Detail label="Agreed yearly price">{override.agreedYearlyPaise != null ? `${paise(override.agreedYearlyPaise)} + GST` : 'As the plan'}</Detail>
                <Detail label="Last changed">
                  {day(override.updatedAt)}
                  {override.updatedByEmail ? ` by ${override.updatedByEmail}` : ''}
                </Detail>
                <div className="sm:col-span-2">
                  <Detail label="Notes">{override.notes ? <span className="whitespace-pre-wrap">{override.notes}</span> : '—'}</Detail>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500 sm:col-span-2">No Enterprise record. This workspace follows the limits and price of its plan.</p>
            )}
          </dl>
        </div>
      )}

      <TermsHistory companyId={companyId} />

      {dialog === 'edit' && <EditDialog companyId={companyId} override={override} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && <RemoveDialog companyId={companyId} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && <BankTransferDialog companyId={companyId} onClose={() => setDialog(null)} />}
    </section>
  );
}
