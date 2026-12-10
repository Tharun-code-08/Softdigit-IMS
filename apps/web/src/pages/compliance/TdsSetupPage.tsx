import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  useCreateTdsCertificate,
  useCreateTdsSection,
  useSeedTdsSections,
  useTdsOverview,
  useUpdateTdsSection,
  type TdsOverview,
  type TdsSection,
} from '@/hooks/compliance/use-tds';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../accounting/format-date';
import { selectClass } from '../accounting/StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';
const box = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const pct = (v: string | number) => `${Number(v)}%`;
const amount = (v: string | number | null) => (v === null || v === '' ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/** The sections TDS is deducted under, their rates and thresholds, and suppliers' lower deduction certificates. */
export function TdsSetupPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'compliance:write');
  const overviewQuery = useTdsOverview();
  const seed = useSeedTdsSections();
  const onSeed = () => seed.mutate(undefined, { onSuccess: (r) => toast.success(r.created === 0 ? 'Every standard section is already there' : `${r.created} standard ${r.created === 1 ? 'section' : 'sections'} added`), onError: fail('Could not add the standard sections') });
  return (
    <div className="space-y-6">
      <PageHeader
        title="TDS"
        description="The sections TDS is deducted under on supplier bills and advances: rates, thresholds and the TDS Payable account. Give a supplier its section (and PAN) under Party tax identity."
      >
        <Button variant="outline" asChild>
          <Link to="/compliance/tds/report">TDS computation</Link>
        </Button>
        {canEdit ? (
          <Button variant="outline" onClick={onSeed} disabled={seed.isPending}>
            {seed.isPending ? 'Adding…' : 'Add standard sections'}
          </Button>
        ) : null}
      </PageHeader>
      <QueryState query={overviewQuery} what="TDS setup" isEmpty={() => false}>
        {(data) => (
          <>
            <Sections data={data} canEdit={canEdit} />
            <Certificates data={data} canEdit={canEdit} />
          </>
        )}
      </QueryState>
    </div>
  );
}

function Sections({ data, canEdit }: { data: TdsOverview; canEdit: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className={box} data-testid="tds-sections">
      <div>
        <h2 className="font-semibold">Sections</h2>
        <p className="text-sm text-muted-foreground">
          A bill above the single-bill threshold, or a supplier whose total this fiscal year passes the yearly threshold, has TDS deducted (on the value before GST). Once
          the yearly threshold is passed, the bill also takes what the supplier&apos;s earlier bills this year did not deduct. Without a PAN, the no-PAN rate applies.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[46rem] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Section</th>
              <th className={th}>Individual / HUF</th>
              <th className={th}>Others</th>
              <th className={th}>No PAN</th>
              <th className={th}>Single bill above</th>
              <th className={th}>Year above</th>
              <th className={th}>Account</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {data.sections.map((s) =>
              editing === s.id ? (
                <SectionEditor key={s.id} section={s} onDone={() => setEditing(null)} />
              ) : (
                <tr key={s.id} className={`border-b border-border/60 last:border-0 ${s.isActive ? '' : 'text-muted-foreground'}`}>
                  <td className={td}>
                    <span className="font-medium">{s.code}</span> {s.name}
                    {s.onExcessOnly ? <span className="ml-1 text-xs text-muted-foreground">(on the excess only)</span> : null}
                    {s.isActive ? null : <span className="ml-1 text-xs">(off)</span>}
                  </td>
                  <td className={td}>{pct(s.rateIndividual)}</td>
                  <td className={td}>{pct(s.rateOther)}</td>
                  <td className={td}>{pct(s.rateNoPan)}</td>
                  <td className={td}>{amount(s.singleThreshold)}</td>
                  <td className={td}>{amount(s.annualThreshold)}</td>
                  <td className={td}>{s.account ? `${s.account.code} ${s.account.name}` : 'TDS Payable'}</td>
                  <td className={`${td} text-right`}>
                    {canEdit ? (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(s.id)}>
                        Edit
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {canEdit ? <NewSection /> : null}
    </section>
  );
}

function SectionEditor({ section, onDone }: { section: TdsSection; onDone: () => void }) {
  const update = useUpdateTdsSection();
  const [form, setForm] = useState({
    rateIndividual: String(Number(section.rateIndividual)),
    rateOther: String(Number(section.rateOther)),
    rateNoPan: String(Number(section.rateNoPan)),
    singleThreshold: section.singleThreshold === null ? '' : String(Number(section.singleThreshold)),
    annualThreshold: section.annualThreshold === null ? '' : String(Number(section.annualThreshold)),
    isActive: section.isActive,
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const save = () =>
    update.mutate(
      {
        id: section.id,
        rateIndividual: Number(form.rateIndividual),
        rateOther: Number(form.rateOther),
        rateNoPan: Number(form.rateNoPan),
        singleThreshold: numberOrNull(form.singleThreshold),
        annualThreshold: numberOrNull(form.annualThreshold),
        isActive: form.isActive,
      },
      { onSuccess: () => (toast.success(`${section.code} saved: bills from now on use it`), onDone()), onError: fail('Could not save the section') },
    );
  const field = (key: 'rateIndividual' | 'rateOther' | 'rateNoPan' | 'singleThreshold' | 'annualThreshold', label: string) => (
    <td className={td}>
      <Input aria-label={`${section.code} ${label}`} inputMode="decimal" className="h-8 w-24" value={form[key]} onChange={(e) => set({ [key]: e.target.value.replace(/[^0-9.]/g, '') })} />
    </td>
  );
  return (
    <tr className="border-b border-border/60 bg-muted/30">
      <td className={td}>
        <span className="font-medium">{section.code}</span>
        <label className="ml-2 inline-flex items-center gap-1 text-xs">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> On
        </label>
      </td>
      {field('rateIndividual', 'individual rate')}
      {field('rateOther', 'others rate')}
      {field('rateNoPan', 'no-PAN rate')}
      {field('singleThreshold', 'single-bill threshold')}
      {field('annualThreshold', 'yearly threshold')}
      <td className={td} />
      <td className={`${td} whitespace-nowrap text-right`}>
        <Button size="sm" onClick={save} disabled={update.isPending}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </td>
    </tr>
  );
}

function NewSection() {
  const create = useCreateTdsSection();
  const blank = { code: '', name: '', rateIndividual: '', rateOther: '', rateNoPan: '20', singleThreshold: '', annualThreshold: '' };
  const [form, setForm] = useState(blank);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const ready = form.code.trim() && form.name.trim() && form.rateIndividual !== '' && form.rateOther !== '' && form.rateNoPan !== '';
  const add = () =>
    create.mutate(
      {
        code: form.code.trim(),
        name: form.name.trim(),
        rateIndividual: Number(form.rateIndividual),
        rateOther: Number(form.rateOther),
        rateNoPan: Number(form.rateNoPan),
        singleThreshold: numberOrNull(form.singleThreshold),
        annualThreshold: numberOrNull(form.annualThreshold),
      },
      { onSuccess: () => (toast.success('Section added'), setForm(blank)), onError: fail('Could not add the section') },
    );
  const input = (key: keyof typeof form, label: string, decimal = false) => (
    <label className="space-y-1">
      <span className={caption}>{label}</span>
      <Input inputMode={decimal ? 'decimal' : undefined} className="h-9" value={form[key]} onChange={(e) => set({ [key]: decimal ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value })} />
    </label>
  );
  return (
    <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-4">
      {input('code', 'New section code')}
      {input('name', 'Name')}
      {input('rateIndividual', 'Individual / HUF %', true)}
      {input('rateOther', 'Others %', true)}
      {input('rateNoPan', 'No PAN %', true)}
      {input('singleThreshold', 'Single bill above', true)}
      {input('annualThreshold', 'Year above', true)}
      <div className="flex items-end">
        <Button onClick={add} disabled={!ready || create.isPending}>
          Add section
        </Button>
      </div>
    </div>
  );
}

function Certificates({ data, canEdit }: { data: TdsOverview; canEdit: boolean }) {
  return (
    <section className={box} data-testid="tds-certificates">
      <div>
        <h2 className="font-semibold">Lower deduction certificates</h2>
        <p className="text-sm text-muted-foreground">
          A supplier&apos;s section 197 certificate: its lower rate applies to their bills under the section, within its dates, until its limit is used.
        </p>
      </div>
      {data.certificates.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Certificate</th>
                <th className={th}>Supplier</th>
                <th className={th}>Section</th>
                <th className={th}>Rate</th>
                <th className={th}>Used of limit</th>
                <th className={th}>Valid</th>
              </tr>
            </thead>
            <tbody>
              {data.certificates.map((c) => (
                <tr key={c.id} className="border-b border-border/60 last:border-0">
                  <td className={td}>{c.certificateNumber}</td>
                  <td className={td}>{c.supplier?.supplierName ?? '—'}</td>
                  <td className={td}>{c.section?.code ?? '—'}</td>
                  <td className={td}>{pct(c.rate)}</td>
                  <td className={td}>
                    {amount(c.usedAmount)} of {amount(c.limitAmount)}
                  </td>
                  <td className={td}>
                    {formatDate(c.validFrom)} to {formatDate(c.validTo)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No certificates recorded.</p>
      )}
      {canEdit ? <NewCertificate sections={data.sections.filter((s) => s.isActive)} /> : null}
    </section>
  );
}

function NewCertificate({ sections }: { sections: TdsSection[] }) {
  const create = useCreateTdsCertificate();
  const { data: suppliers = [] } = useSuppliers();
  const blank = { supplierId: '', sectionId: '', certificateNumber: '', rate: '', limitAmount: '', validFrom: '', validTo: '' };
  const [form, setForm] = useState(blank);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const ready = form.supplierId && form.sectionId && form.certificateNumber.trim() && form.rate !== '' && Number(form.limitAmount) > 0 && form.validFrom && form.validTo;
  const add = () =>
    create.mutate(
      { ...form, certificateNumber: form.certificateNumber.trim(), rate: Number(form.rate), limitAmount: Number(form.limitAmount) },
      { onSuccess: () => (toast.success('Certificate recorded'), setForm(blank)), onError: fail('Could not record the certificate') },
    );
  return (
    <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-4">
      <label className="space-y-1">
        <span className={caption}>Supplier</span>
        <select aria-label="Certificate supplier" className={selectClass} value={form.supplierId} onChange={(e) => set({ supplierId: e.target.value })}>
          <option value="">Choose…</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.supplierName}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className={caption}>Section</span>
        <select aria-label="Certificate section" className={selectClass} value={form.sectionId} onChange={(e) => set({ sectionId: e.target.value })}>
          <option value="">Choose…</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className={caption}>Certificate no.</span>
        <Input className="h-9" value={form.certificateNumber} onChange={(e) => set({ certificateNumber: e.target.value })} />
      </label>
      <label className="space-y-1">
        <span className={caption}>Rate %</span>
        <Input inputMode="decimal" className="h-9" value={form.rate} onChange={(e) => set({ rate: e.target.value.replace(/[^0-9.]/g, '') })} />
      </label>
      <label className="space-y-1">
        <span className={caption}>Limit (value before GST)</span>
        <Input inputMode="decimal" className="h-9" value={form.limitAmount} onChange={(e) => set({ limitAmount: e.target.value.replace(/[^0-9.]/g, '') })} />
      </label>
      <label className="space-y-1">
        <span className={caption}>Valid from</span>
        <Input type="date" className="h-9" value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} />
      </label>
      <label className="space-y-1">
        <span className={caption}>Valid to</span>
        <Input type="date" className="h-9" value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} />
      </label>
      <div className="flex items-end">
        <Button onClick={add} disabled={!ready || create.isPending}>
          Record certificate
        </Button>
      </div>
    </div>
  );
}
