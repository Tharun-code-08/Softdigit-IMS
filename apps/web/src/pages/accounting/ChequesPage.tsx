import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { useConfirm } from '@/hooks/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBankAccounts } from '@/hooks/accounting/use-banking';
import {
  CHEQUE_FIELDS,
  type ChequeLayout,
  type ChequeTemplate,
  type ChequeTemplateInput,
  CTS_2010_LAYOUT,
  printCheque,
  type PrintChequeInput,
  useChequeTemplates,
  useCreateChequeTemplate,
  useDeleteChequeTemplate,
  useUpdateChequeTemplate,
} from '@/hooks/accounting/use-cheques';
import { usePaymentEntries } from '@/hooks/accounting/use-payment-entries';
import { useSupplierPayments } from '@/hooks/use-supplier-payments';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day, masked, money } from './banking-format';
import { selectClass } from './StatementTable';

/** A form field: full width on a phone, its own width from sm up. */
const field = 'w-full space-y-1 text-sm sm:w-auto';
const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const todayIso = () => localDateString();

const blankTemplate = (): ChequeTemplateInput => ({
  name: '',
  bankAccountId: null,
  paper: 'CHEQUE',
  widthMm: 202,
  heightMm: 92,
  offsetXMm: 0,
  offsetYMm: 0,
  fontSizePt: 11,
  dateStyle: 'BOXES',
  acPayee: true,
  printAccountNumber: false,
  signatoryText: null,
  layout: structuredClone(CTS_2010_LAYOUT),
});
const inputFrom = (t: ChequeTemplate): ChequeTemplateInput => ({
  name: t.name,
  bankAccountId: t.bankAccountId,
  paper: t.paper,
  widthMm: t.widthMm,
  heightMm: t.heightMm,
  offsetXMm: t.offsetXMm,
  offsetYMm: t.offsetYMm,
  fontSizePt: t.fontSizePt,
  dateStyle: t.dateStyle,
  acPayee: t.acPayee,
  printAccountNumber: t.printAccountNumber,
  signatoryText: t.signatoryText,
  layout: structuredClone(t.layout),
});

/**
 * Cheque printing (accounting roadmap 5.2c): templates saying where each bank's cheque leaf takes the date, payee,
 * amount in words and figures (CTS-2010 by default, adjusted with a test print), and cheques printed for a payment
 * entry, a supplier payment or a payee and amount given. Every print is recorded in the audit log.
 */
export function ChequesPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const templatesQuery = useChequeTemplates();
  const templates = templatesQuery.data ?? [];
  const [editing, setEditing] = useState<ChequeTemplate | 'new' | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader title="Cheque printing" description="Print cheques on your banks' leaves, laid out once per bank">
        <Button asChild variant="outline">
          <Link to="/accounting/banking">Bank accounts</Link>
        </Button>
      </PageHeader>
      <section className={section} aria-labelledby="cheque-templates-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cheque-templates-heading" className="font-semibold">
            Cheque layouts
          </h2>
          {canEdit && editing === null ? (
            <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
              Add a layout
            </Button>
          ) : null}
        </div>
        <QueryState
          query={templatesQuery}
          what="cheque layouts"
          emptyTitle="No layouts yet"
          emptyDescription="Add one for each bank whose cheques you print; it starts as a standard CTS-2010 leaf."
        >
          {(rows) => <Templates templates={rows} canEdit={canEdit} onEdit={setEditing} />}
        </QueryState>
      </section>
      {canEdit && editing !== null ? <TemplateForm key={editing === 'new' ? 'new' : editing.id} template={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
      {canEdit && templates.length ? <PrintCheque templates={templates} /> : null}
    </div>
  );
}

function Templates({ templates, canEdit, onEdit }: { templates: ChequeTemplate[]; canEdit: boolean; onEdit: (t: ChequeTemplate) => void }) {
  const remove = useDeleteChequeTemplate();
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async (t: ChequeTemplate) => {
    if (!(await confirm({ title: `Delete the layout “${t.name}”?`, confirmLabel: 'Delete layout', variant: 'destructive' }))) return;
    remove.mutate({ id: t.id }, { onSuccess: () => toast.success('Layout deleted'), onError: fail('Could not delete the layout') });
  };
  return (
    <div className="overflow-x-auto">
      {confirmDialog}
      <table className="w-full min-w-[40rem] text-sm" data-testid="cheque-templates">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Layout</th>
            <th className={th}>Bank account</th>
            <th className={th}>Paper</th>
            <th className={th}>Date</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {templates.map((t) => (
            <tr key={t.id} className="border-b border-border/60 last:border-0" data-testid={`template-${t.id}`}>
              <td className={cn(td, 'font-medium')}>{t.name}</td>
              <td className={td}>{t.bankAccount ? `${t.bankAccount.bankName} ${masked(t.bankAccount.accountNumber)}` : 'Any'}</td>
              <td className={td}>
                {t.paper === 'A4' ? 'A4 page' : 'Cheque-size page'} · {t.widthMm} × {t.heightMm} mm
              </td>
              <td className={td}>{t.dateStyle === 'BOXES' ? 'In boxes (DDMMYYYY)' : 'As text (DD/MM/YYYY)'}</td>
              <td className="py-1.5 text-right whitespace-nowrap">
                {canEdit ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => onEdit(t)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onRemove(t)}>
                      Delete
                    </Button>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumberField({ label, value, onChange, step = 0.5, min, max }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) {
  return (
    <label className="space-y-1 text-sm">
      <span className={caption}>{label}</span>
      <Input aria-label={label} type="number" step={step} min={min} max={max} className="w-24" value={Number.isFinite(value) ? value : ''} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function TemplateForm({ template, onDone }: { template: ChequeTemplate | null; onDone: () => void }) {
  const create = useCreateChequeTemplate();
  const update = useUpdateChequeTemplate();
  const { data: accounts = [] } = useBankAccounts();
  const [draft, setDraft] = useState<ChequeTemplateInput>(() => (template ? inputFrom(template) : blankTemplate()));
  const [testing, setTesting] = useState(false);
  const set = <K extends keyof ChequeTemplateInput>(key: K, value: ChequeTemplateInput[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setPoint = (field: keyof ChequeLayout, key: string, value: number) => setDraft((d) => ({ ...d, layout: { ...d.layout, [field]: { ...d.layout[field], [key]: value } } }));
  const outside = CHEQUE_FIELDS.find((f) => draft.layout[f.key].x > draft.widthMm || draft.layout[f.key].y > draft.heightMm);
  const problem = !draft.name.trim() ? 'Name the layout.' : outside ? `The ${outside.label.toLowerCase()} falls outside the cheque.` : null;
  const onSave = () => {
    const input = { ...draft, name: draft.name.trim(), signatoryText: draft.signatoryText?.trim() || null };
    const done = {
      onSuccess: () => {
        toast.success(template ? 'Layout saved' : 'Layout added');
        onDone();
      },
      onError: fail('Could not save the layout'),
    };
    if (template) update.mutate({ id: template.id, ...input }, done);
    else create.mutate(input, done);
  };
  const onTest = async () => {
    if (!template) return;
    setTesting(true);
    try {
      await printCheque(template.id, { payee: 'Sample Payee Private Limited', amount: 123456.78, date: todayIso() });
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not print the test cheque'));
    } finally {
      setTesting(false);
    }
  };
  return (
    <section className={section} aria-labelledby="cheque-template-form-heading" data-testid="cheque-template-form">
      <h2 id="cheque-template-form-heading" className="font-semibold">
        {template ? `Edit “${template.name}”` : 'Add a cheque layout'}
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Layout name" className="w-56" maxLength={100} value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="HDFC cheque" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Bank account</span>
          <select aria-label="Layout bank account" className={cn(selectClass, 'w-56')} value={draft.bankAccountId ?? ''} onChange={(e) => set('bankAccountId', e.target.value || null)}>
            <option value="">Any</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bankName} {masked(a.accountNumber)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Paper</span>
          <select aria-label="Layout paper" className={cn(selectClass, 'w-48')} value={draft.paper} onChange={(e) => set('paper', e.target.value as ChequeTemplateInput['paper'])}>
            <option value="CHEQUE">Cheque-size page</option>
            <option value="A4">A4 page, cheque at the top</option>
          </select>
        </label>
        <NumberField label="Width (mm)" value={draft.widthMm} onChange={(v) => set('widthMm', v)} min={50} max={300} />
        <NumberField label="Height (mm)" value={draft.heightMm} onChange={(v) => set('heightMm', v)} min={30} max={300} />
        <NumberField label="Move right (mm)" value={draft.offsetXMm} onChange={(v) => set('offsetXMm', v)} min={-50} max={50} />
        <NumberField label="Move down (mm)" value={draft.offsetYMm} onChange={(v) => set('offsetYMm', v)} min={-50} max={50} />
        <NumberField label="Font size (pt)" value={draft.fontSizePt} onChange={(v) => set('fontSizePt', v)} step={1} min={7} max={18} />
        <label className="space-y-1 text-sm">
          <span className={caption}>Date</span>
          <select aria-label="Layout date style" className={cn(selectClass, 'w-48')} value={draft.dateStyle} onChange={(e) => set('dateStyle', e.target.value as ChequeTemplateInput['dateStyle'])}>
            <option value="BOXES">In boxes (DDMMYYYY)</option>
            <option value="TEXT">As text (DD/MM/YYYY)</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Signatory line (optional)</span>
          <Input aria-label="Layout signatory" className="w-56" maxLength={100} value={draft.signatoryText ?? ''} onChange={(e) => set('signatoryText', e.target.value)} placeholder="For Welsolved Retail Pvt Ltd" />
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.acPayee} onChange={(e) => set('acPayee', e.target.checked)} />
          Cross it A/C payee
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.printAccountNumber} onChange={(e) => set('printAccountNumber', e.target.checked)} />
          Print the account number
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm" data-testid="cheque-layout">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Field</th>
              <th className={th}>From the left (mm)</th>
              <th className={th}>From the top (mm)</th>
              <th className={th}>More</th>
            </tr>
          </thead>
          <tbody>
            {CHEQUE_FIELDS.map((f) => {
              const point = draft.layout[f.key] as Record<string, number>;
              return (
                <tr key={f.key} className="border-b border-border/60 last:border-0">
                  <td className={td}>{f.label}</td>
                  <td className={td}>
                    <Input aria-label={`${f.label} from the left`} type="number" step={0.5} min={0} className="w-24" value={point.x} onChange={(e) => setPoint(f.key, 'x', Number(e.target.value))} />
                  </td>
                  <td className={td}>
                    <Input aria-label={`${f.label} from the top`} type="number" step={0.5} min={0} className="w-24" value={point.y} onChange={(e) => setPoint(f.key, 'y', Number(e.target.value))} />
                  </td>
                  <td className={cn(td, 'space-x-2 whitespace-nowrap')}>
                    {(f.extra ?? []).map((x) => (
                      <label key={x.key} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        {x.label}
                        <Input aria-label={`${f.label} ${x.label.toLowerCase()}`} type="number" step={0.1} min={0} className="w-20" value={point[x.key]} onChange={(e) => setPoint(f.key, x.key, Number(e.target.value))} />
                      </label>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {template ? 'Save layout' : 'Add layout'}
        </Button>
        {template ? (
          <Button variant="outline" onClick={onTest} disabled={testing}>
            Test print
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <span className="text-sm text-muted-foreground">{problem ?? (template ? 'Print a test on plain paper, hold it over a leaf, and move what does not line up.' : 'Save it, then print a test.')}</span>
      </div>
    </section>
  );
}

type Source = 'PAYMENT_ENTRY' | 'SUPPLIER_PAYMENT' | 'OTHER';

function PrintCheque({ templates }: { templates: ChequeTemplate[] }) {
  const [params] = useSearchParams();
  const entryParam = params.get('entry');
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? '');
  const [source, setSource] = useState<Source>('PAYMENT_ENTRY');
  const [entryId, setEntryId] = useState(entryParam ?? '');
  const [paymentId, setPaymentId] = useState('');
  const [form, setForm] = useState({ payee: '', amount: '', date: '' });
  const [printing, setPrinting] = useState(false);
  const { data: entries = [] } = usePaymentEntries({ paymentType: 'PAY', status: 'SUBMITTED' });
  const { data: payments = [] } = useSupplierPayments();
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  const input = (): PrintChequeInput | null => {
    const overrides = { ...(form.payee.trim() ? { payee: form.payee.trim() } : {}), ...(form.date ? { date: form.date } : {}) };
    if (source === 'PAYMENT_ENTRY') return entryId ? { source: { type: 'PAYMENT_ENTRY', id: entryId }, ...overrides } : null;
    if (source === 'SUPPLIER_PAYMENT') return paymentId ? { source: { type: 'SUPPLIER_PAYMENT', id: paymentId }, ...overrides } : null;
    const amount = Number(form.amount);
    return form.payee.trim() && amount > 0 && form.date ? { payee: form.payee.trim(), amount, date: form.date } : null;
  };
  const ready = input();
  const onPrint = async () => {
    if (!template || !ready) return;
    setPrinting(true);
    try {
      await printCheque(template.id, ready);
      toast.success('Cheque printed (saved as a PDF)');
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not print the cheque'));
    } finally {
      setPrinting(false);
    }
  };
  return (
    <section className={section} aria-labelledby="print-cheque-heading" data-testid="print-cheque">
      <h2 id="print-cheque-heading" className="font-semibold">
        Print a cheque
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className={field}>
          <span className={caption}>Layout</span>
          <select aria-label="Cheque layout" className={cn(selectClass, 'sm:w-56')} value={template?.id ?? ''} onChange={(e) => setTemplateId(e.target.value)}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          <span className={caption}>For</span>
          <select aria-label="Cheque for" className={cn(selectClass, 'sm:w-56')} value={source} onChange={(e) => setSource(e.target.value as Source)}>
            <option value="PAYMENT_ENTRY">A payment entry</option>
            <option value="SUPPLIER_PAYMENT">A supplier payment</option>
            <option value="OTHER">Someone else</option>
          </select>
        </label>
        {source === 'PAYMENT_ENTRY' ? (
          <label className={field}>
            <span className={caption}>Payment entry</span>
            <select aria-label="Payment entry" className={cn(selectClass, 'sm:w-96')} value={entryId} onChange={(e) => setEntryId(e.target.value)}>
              <option value="">Choose a payment…</option>
              {entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.entryNumber} · {e.partyName} · {money(e.paidOut)} · {day(e.postingDate)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {source === 'SUPPLIER_PAYMENT' ? (
          <label className={field}>
            <span className={caption}>Supplier payment</span>
            <select aria-label="Supplier payment" className={cn(selectClass, 'sm:w-96')} value={paymentId} onChange={(e) => setPaymentId(e.target.value)}>
              <option value="">Choose a payment…</option>
              {payments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.paymentNumber}
                  {p.supplierBill ? ` · bill ${p.supplierBill.billNumber}` : ''} · {money(p.amount)} · {day(p.paymentDate)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {source === 'OTHER' ? (
          <label className={field}>
            <span className={caption}>Amount</span>
            <Input aria-label="Cheque amount" type="number" min={0} step="0.01" className="w-full sm:w-36" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
          </label>
        ) : null}
        <label className={field}>
          <span className={caption}>{source === 'OTHER' ? 'Payee' : 'Payee (optional, to change the name)'}</span>
          <Input aria-label="Cheque payee" className="w-full sm:w-64" maxLength={150} value={form.payee} onChange={(e) => setForm((f) => ({ ...f, payee: e.target.value }))} />
        </label>
        <label className={field}>
          <span className={caption}>{source === 'OTHER' ? 'Date' : 'Date (optional, for a post-dated cheque)'}</span>
          <Input aria-label="Cheque date" type="date" className="w-full sm:w-44" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
        </label>
        <Button onClick={onPrint} disabled={!ready || printing}>
          {printing ? 'Printing…' : 'Print cheque'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">A payment entry prints what the bank pays (less any TDS). Every cheque printed is recorded in the audit log.</p>
    </section>
  );
}

export default ChequesPage;
