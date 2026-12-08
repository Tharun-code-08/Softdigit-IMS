import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ALLOWED_GST_RATES,
  type GstOverview,
  type TaxKind,
  type TaxPreview,
  useCreateHsn,
  useCreateItemTaxTemplate,
  useCreateRegistration,
  useCreateRule,
  useCreateGstLut,
  useDeleteGstLut,
  useDeleteHsn,
  useGstLuts,
  useDeleteRule,
  useGstOverview,
  useImportHsn,
  useSeedGstDefaults,
  useSetShopRegistration,
  useTaxPreview,
  useUpdateHsn,
  useUpdateRegistration,
} from '@/hooks/compliance/use-gst';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../accounting/format-date';
import { selectClass } from '../accounting/StatementTable';

/** A form field: full width on a phone, its own width from sm up. */
const field = 'w-full space-y-1 text-sm sm:w-auto';
const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const SUPPLY_LABEL: Record<string, string> = { ANY: 'Any', INTRA_STATE: 'In-state', INTER_STATE: 'Out-of-state' };
const PARTY_LABEL: Record<string, string> = { ANY: 'Any', REGISTERED: 'Registered (GSTIN)', UNREGISTERED: 'Unregistered' };
const REGISTRATION_TYPE_LABEL: Record<string, string> = { REGULAR: 'Regular', COMPOSITION: 'Composition', SEZ: 'SEZ' };
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const pct = (v: string) => `${Number(v)}%`;

/**
 * GST masters: registrations and shops, rates, HSN/SAC codes, templates and rules, and a preview of how a document would be taxed.
 * It works without the books (module partition): then the templates and rules, which name ledger accounts, are left out.
 */
export function GstSetupPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'compliance:write');
  const overviewQuery = useGstOverview();
  const seed = useSeedGstDefaults();
  const onSeed = () =>
    seed.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(
          r.booksSetUp === false
            ? `GST defaults: ${r.rates ?? 0} rates, ${r.registrations ?? 0} registrations added. Tax templates and rules come with the books set-up.`
            : `GST defaults: ${r.rates ?? 0} rates, ${r.templates ?? 0} templates, ${r.rules ?? 0} rules, ${r.registrations ?? 0} registrations added`,
        ),
      onError: fail('Could not set up the GST defaults'),
    });
  return (
    <div className="space-y-6">
      <PageHeader title="GST setup" description="Your GSTINs and e-invoicing, the rates and HSN codes, and the rules that decide how documents are taxed">
        <Button variant="outline" asChild>
          <Link to="/compliance/gst/registers">GST registers</Link>
        </Button>
        {canEdit ? (
          <Button variant="outline" onClick={onSeed} disabled={seed.isPending}>
            {seed.isPending ? 'Setting up…' : 'Add missing defaults'}
          </Button>
        ) : null}
      </PageHeader>
      <QueryState query={overviewQuery} what="GST setup" isEmpty={() => false}>
        {(data) => (
        <>
          <Registrations data={data} canEdit={canEdit} />
          <LettersOfUndertaking data={data} canEdit={canEdit} />
          <section className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4" aria-label="E-invoicing">
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">E-invoicing</h2>
              <p className="text-sm text-muted-foreground">GST portal credentials, e-invoicing for each GSTIN, and every e-invoice with its IRN.</p>
            </div>
            <Button variant="outline" asChild>
              <Link to="/compliance/gst/einvoicing">Open e-invoicing</Link>
            </Button>
          </section>
          <Rates data={data} canEdit={canEdit} />
          <HsnCodes data={data} canEdit={canEdit} />
          {data.booksSetUp === false ? <NoBooksNote /> : <TemplatesAndRules data={data} canEdit={canEdit} />}
          <PreviewCalculator data={data} />
        </>
        )}
      </QueryState>
    </div>
  );
}

function Registrations({ data, canEdit }: { data: GstOverview; canEdit: boolean }) {
  const create = useCreateRegistration();
  const update = useUpdateRegistration();
  const setShop = useSetShopRegistration();
  const [gstin, setGstin] = useState('');
  const [legalName, setLegalName] = useState('');
  const [type, setType] = useState('REGULAR');
  const add = () =>
    create.mutate(
      { gstin: gstin.trim(), legalName: legalName.trim() || undefined, registrationType: type },
      {
        onSuccess: (r) => {
          toast.success(`${r.gstin} added`);
          setGstin('');
          setLegalName('');
        },
        onError: fail('Could not add the GSTIN'),
      },
    );
  return (
    <section className={section} aria-labelledby="gst-registrations-heading">
      <h2 id="gst-registrations-heading" className="font-semibold">
        Registrations (GSTINs)
      </h2>
      {data.registrations.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm" data-testid="gst-registrations">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>GSTIN</th>
                <th className={th}>State</th>
                <th className={th}>Legal name</th>
                <th className={th}>Type</th>
                <th className={th}>Shops</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {data.registrations.map((r) => (
                <tr key={r.id} className={cn('border-b border-border/60 last:border-0', !r.isActive && 'text-muted-foreground')}>
                  <td className={cn(td, 'font-mono text-xs')}>
                    {r.gstin}
                    {r.isDefault ? <span className="ml-2 font-sans text-xs text-emerald-700 dark:text-emerald-300">default</span> : null}
                  </td>
                  <td className={td}>{r.stateCode}</td>
                  <td className={td}>{r.legalName ?? '—'}</td>
                  <td className={td}>{REGISTRATION_TYPE_LABEL[r.registrationType] ?? r.registrationType}</td>
                  <td className={td}>{r.shops.map((s) => s.name).join(', ') || '—'}</td>
                  <td className="py-1.5 text-right">
                    {canEdit && !r.isDefault && r.isActive ? (
                      <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: r.id, isDefault: true }, { onError: fail('Could not change the default') })}>
                        Make default
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No GSTINs yet.</p>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3" data-testid="add-registration">
          <label className={field}>
            <span className={caption}>GSTIN</span>
            <Input aria-label="New GSTIN" className="w-full font-mono uppercase sm:w-48" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
          </label>
          <label className={field}>
            <span className={caption}>Legal name</span>
            <Input aria-label="Legal name" className="w-full sm:w-56" maxLength={200} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          </label>
          <label className={field}>
            <span className={caption}>Type</span>
            <select aria-label="Registration type" className={cn(selectClass, 'sm:w-40')} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="REGULAR">Regular</option>
              <option value="COMPOSITION">Composition</option>
              <option value="SEZ">SEZ</option>
            </select>
          </label>
          <Button onClick={add} disabled={gstin.trim().length !== 15 || create.isPending}>
            Add GSTIN
          </Button>
        </div>
      ) : null}

      <h3 className="pt-2 text-sm font-medium">Which GSTIN each shop sells under</h3>
      <table className="w-full text-sm" data-testid="gst-shops">
        <tbody>
          {data.shops.map((s) => (
            <tr key={s.id} className="border-b border-border/60 last:border-0">
              <td className={td}>{s.shopName}</td>
              <td className={td}>
                {canEdit ? (
                  <select
                    aria-label={`GSTIN for ${s.shopName}`}
                    className={cn(selectClass, 'sm:w-64')}
                    value={s.gstRegistrationId ?? ''}
                    onChange={(e) => setShop.mutate({ shopId: s.id, gstRegistrationId: e.target.value || null }, { onSuccess: () => toast.success(`${s.shopName} updated`), onError: fail('Could not change the shop') })}
                  >
                    <option value="">None</option>
                    {data.registrations
                      .filter((r) => r.isActive)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.gstin}
                        </option>
                      ))}
                  </select>
                ) : (
                  <span className="font-mono text-xs">{data.registrations.find((r) => r.id === s.gstRegistrationId)?.gstin ?? s.taxId ?? '—'}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The Indian financial year a date falls in ("2026-27"). */
function financialYearOf(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Letters of undertaking (form GST RFD-11, slice 9.3), one per GSTIN and financial year: exports and supplies to SEZs
 * made under one carry no IGST. One an invoice was made under stays.
 */
function LettersOfUndertaking({ data, canEdit }: { data: GstOverview; canEdit: boolean }) {
  const lutsQuery = useGstLuts();
  const luts = lutsQuery.data ?? [];
  const create = useCreateGstLut();
  const remove = useDeleteGstLut();
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async (l: { id: string; referenceNumber: string; gstin: string }) => {
    if (!(await confirm({ title: `Remove the LUT ${l.referenceNumber}?`, description: `${l.gstin} stops zero-rating exports under it.`, confirmLabel: 'Remove LUT', variant: 'destructive' }))) return;
    remove.mutate(l.id, { onSuccess: () => toast.success('Removed'), onError: fail('Could not remove it') });
  };
  const gstins = [...new Set([...data.registrations.map((r) => r.gstin), ...data.shops.filter((s) => !s.gstRegistrationId && s.taxId).map((s) => s.taxId!.toUpperCase())])].sort();
  const [gstin, setGstin] = useState('');
  const [year, setYear] = useState(() => financialYearOf(new Date().toISOString().slice(0, 10)));
  const [arn, setArn] = useState('');
  const chosenGstin = gstin || gstins[0] || '';
  const onAdd = () =>
    create.mutate(
      { gstin: chosenGstin, financialYear: year.trim(), referenceNumber: arn.trim() },
      {
        onSuccess: () => {
          toast.success(`Letter of undertaking for ${year.trim()} recorded`);
          setArn('');
        },
        onError: fail('Could not record the letter of undertaking'),
      },
    );
  return (
    <section className={section} aria-labelledby="gst-luts-heading">
      <div>
        <h2 id="gst-luts-heading" className="font-semibold">
          Letters of undertaking (LUT)
        </h2>
        <p className="text-sm text-muted-foreground">Exports and supplies to SEZs under a GSTIN&apos;s LUT for the year carry no IGST. File it on the GST portal (form RFD-11), then record its ARN here.</p>
      </div>
      {confirmDialog}
      {lutsQuery.isError ? (
        <QueryErrorLine error={lutsQuery.error} what="letters of undertaking" onRetry={() => void lutsQuery.refetch()} />
      ) : luts.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm" data-testid="gst-luts">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>GSTIN</th>
                <th className={th}>Financial year</th>
                <th className={th}>ARN</th>
                <th className={th}>Valid</th>
                <th className={th}>Invoices</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {luts.map((l) => (
                <tr key={l.id} className="border-b border-border/60 last:border-0">
                  <td className={cn(td, 'font-mono text-xs')}>{l.gstin}</td>
                  <td className={td}>{l.financialYear}</td>
                  <td className={cn(td, 'font-mono text-xs')}>{l.referenceNumber}</td>
                  <td className={td}>
                    {formatDate(l.validFrom)} to {formatDate(l.validTo)}
                  </td>
                  <td className={cn(td, 'tabular-nums')}>{l.invoices}</td>
                  <td className="py-1.5 text-right">
                    {canEdit && !l.invoices ? (
                      <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onRemove(l)}>
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">None recorded.</p>
      )}
      {canEdit && gstins.length ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className={caption}>GSTIN</span>
            <select aria-label="LUT GSTIN" className={selectClass} value={chosenGstin} onChange={(e) => setGstin(e.target.value)}>
              {gstins.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Financial year</span>
            <Input aria-label="LUT financial year" className="w-28" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2026-27" />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>ARN</span>
            <Input aria-label="LUT ARN" className="w-56" value={arn} onChange={(e) => setArn(e.target.value.toUpperCase())} placeholder="As the portal gave it" />
          </label>
          <Button onClick={onAdd} disabled={!chosenGstin || !arn.trim() || create.isPending}>
            Record LUT
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Rates({ data, canEdit }: { data: GstOverview; canEdit: boolean }) {
  const create = useCreateItemTaxTemplate();
  const [name, setName] = useState('');
  const [rate, setRate] = useState('18');
  const [cess, setCess] = useState('');
  const [perUnit, setPerUnit] = useState('');
  const add = () =>
    create.mutate(
      { name: name.trim(), gstRate: Number(rate), cessRate: cess ? Number(cess) : undefined, cessPerUnit: perUnit ? Number(perUnit) : undefined },
      {
        onSuccess: () => {
          toast.success(`${name.trim()} added`);
          setName('');
          setCess('');
          setPerUnit('');
        },
        onError: fail('Could not add the rate'),
      },
    );
  return (
    <section className={section} aria-labelledby="gst-rates-heading">
      <h2 id="gst-rates-heading" className="font-semibold">
        GST rates
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm" data-testid="gst-rates">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Name</th>
              <th className={cn(th, 'text-right')}>GST</th>
              <th className={cn(th, 'text-right')}>Cess</th>
              <th className={cn(th, 'text-right')}>Cess a unit</th>
              <th className={cn(th, 'text-right')}>HSN codes</th>
            </tr>
          </thead>
          <tbody>
            {data.itemTaxTemplates.map((t) => (
              <tr key={t.id} className={cn('border-b border-border/60 last:border-0', !t.isActive && 'text-muted-foreground')}>
                <td className={td}>{t.name}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{pct(t.gstRate)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{Number(t.cessRate) ? pct(t.cessRate) : '—'}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{Number(t.cessPerUnit) ? Number(t.cessPerUnit) : '—'}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{t.hsnCodes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3" data-testid="add-rate">
          <label className="space-y-1 text-sm">
            <span className={caption}>Name</span>
            <Input aria-label="Rate name" className="w-48" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="GST 28% + cess" />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>GST %</span>
            <select aria-label="GST rate" className={cn(selectClass, 'w-24')} value={rate} onChange={(e) => setRate(e.target.value)}>
              {ALLOWED_GST_RATES.map((r) => (
                <option key={r} value={String(r)}>
                  {r}%
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Cess %</span>
            <Input aria-label="Cess rate" inputMode="decimal" className="w-24" value={cess} onChange={(e) => setCess(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Cess a unit</span>
            <Input aria-label="Cess per unit" inputMode="decimal" className="w-24" value={perUnit} onChange={(e) => setPerUnit(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <Button onClick={add} disabled={!name.trim() || create.isPending}>
            Add rate
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function HsnCodes({ data, canEdit }: { data: GstOverview; canEdit: boolean }) {
  const create = useCreateHsn();
  const update = useUpdateHsn();
  const remove = useDeleteHsn();
  const importHsn = useImportHsn();
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async (h: { id: string; code: string }) => {
    if (!(await confirm({ title: `Remove HSN code ${h.code}?`, description: 'Items under it are taxed at their own GST rate again.', confirmLabel: 'Remove code', variant: 'destructive' }))) return;
    remove.mutate(h.id, { onError: fail('Could not remove the code') });
  };
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [templateId, setTemplateId] = useState('');
  const rates = data.itemTaxTemplates.filter((t) => t.isActive);
  const add = () =>
    create.mutate(
      { code: code.trim(), description: description.trim() || undefined, itemTaxTemplateId: templateId || null },
      {
        onSuccess: () => {
          toast.success(`${code.trim()} added`);
          setCode('');
          setDescription('');
        },
        onError: fail('Could not add the code'),
      },
    );
  const onImport = () =>
    importHsn.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(
          `Added ${r.created} code${r.created === 1 ? '' : 's'} from products${r.skipped ? `, ${r.skipped} already listed` : ''}${r.conflicts.length ? `; ${r.conflicts.length} with products at different rates (the most common rate used)` : ''}`,
        ),
      onError: fail('Could not import the codes'),
    });
  return (
    <section className={section} aria-labelledby="gst-hsn-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="gst-hsn-heading" className="font-semibold">
          HSN and SAC codes
        </h2>
        {canEdit ? (
          <Button size="sm" variant="outline" onClick={onImport} disabled={importHsn.isPending}>
            Add codes from products
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">An item is taxed at its HSN code&apos;s rate (a 4-digit heading covers the longer codes under it), else at the product&apos;s own GST rate.</p>
      {confirmDialog}
      {data.hsnCodes.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm" data-testid="gst-hsn">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Code</th>
                <th className={th}>Kind</th>
                <th className={th}>Description</th>
                <th className={th}>Rate</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {data.hsnCodes.map((h) => (
                <tr key={h.id} className="border-b border-border/60 last:border-0">
                  <td className={cn(td, 'font-mono text-xs')}>{h.code}</td>
                  <td className={td}>{h.isService ? 'Service (SAC)' : 'Goods'}</td>
                  <td className={td}>{h.description ?? '—'}</td>
                  <td className={td}>
                    {canEdit ? (
                      <select
                        aria-label={`Rate for ${h.code}`}
                        className={cn(selectClass, 'h-8 w-44')}
                        value={h.itemTaxTemplateId ?? ''}
                        onChange={(e) => update.mutate({ id: h.id, itemTaxTemplateId: e.target.value || null }, { onError: fail('Could not change the rate') })}
                      >
                        <option value="">None</option>
                        {rates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      (h.itemTaxTemplateName ?? '—')
                    )}
                  </td>
                  <td className="py-1.5 text-right">
                    {canEdit ? (
                      <Button size="sm" variant="ghost" aria-label={`Remove ${h.code}`} disabled={remove.isPending} onClick={() => void onRemove(h)}>
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No codes yet.</p>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3" data-testid="add-hsn">
          <label className="space-y-1 text-sm">
            <span className={caption}>HSN / SAC</span>
            <Input aria-label="New HSN code" inputMode="numeric" className="w-32 font-mono" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Description</span>
            <Input aria-label="HSN description" className="w-56" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Rate</span>
            <select aria-label="HSN rate" className={cn(selectClass, 'w-44')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">None</option>
              {rates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={add} disabled={code.length < 4 || create.isPending}>
            Add code
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** In place of the templates and rules while the company has no books, and so no ledger accounts for them to name. */
function NoBooksNote() {
  return (
    <section className={section} aria-labelledby="gst-rules-heading" data-testid="gst-no-books">
      <h2 id="gst-rules-heading" className="font-semibold">
        Templates and rules
      </h2>
      <p className="text-sm text-muted-foreground">
        Tax templates and rules decide which ledger accounts GST is posted to. They are added when the books are set up in Accounting; tax on documents and the GST returns do not need them.
      </p>
    </section>
  );
}

function TemplatesAndRules({ data, canEdit }: { data: GstOverview; canEdit: boolean }) {
  const create = useCreateRule();
  const remove = useDeleteRule();
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async (r: { id: string; priority: number; templateName: string }) => {
    if (!(await confirm({ title: `Remove the rule for ${r.templateName} (priority ${r.priority})?`, description: 'Documents it would have picked a template for fall to the next rule.', confirmLabel: 'Remove rule', variant: 'destructive' }))) return;
    remove.mutate(r.id, { onError: fail('Could not remove the rule') });
  };
  const [kind, setKind] = useState<TaxKind>('SALES');
  const [priority, setPriority] = useState('5');
  const [supply, setSupply] = useState('ANY');
  const [party, setParty] = useState('ANY');
  const [state, setState] = useState('');
  const [templateId, setTemplateId] = useState('');
  const templates = data.templates.filter((t) => t.kind === kind && t.isActive);
  const add = () =>
    create.mutate(
      { kind, priority: Number(priority), supply, partyRegistered: party, partyStateCode: state || null, taxTemplateId: templateId },
      {
        onSuccess: () => {
          toast.success('Rule added');
          setTemplateId('');
        },
        onError: fail('Could not add the rule'),
      },
    );
  return (
    <section className={section} aria-labelledby="gst-rules-heading">
      <h2 id="gst-rules-heading" className="font-semibold">
        Templates and rules
      </h2>
      <div className="grid gap-2 sm:grid-cols-2" data-testid="gst-templates">
        {data.templates.map((t) => (
          <div key={t.id} className={cn('rounded-lg border border-border/70 p-3 text-sm', !t.isActive && 'opacity-60')}>
            <p className="font-medium">
              {t.name} <span className="ml-1 text-xs font-normal text-muted-foreground">{t.kind === 'SALES' ? 'Sales' : 'Purchases'}</span>
            </p>
            <ul className="text-xs text-muted-foreground">
              {t.components.map((c) => (
                <li key={c.component}>
                  {c.component} → {c.accountName}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">A document gets the template of the first rule (lowest priority) whose conditions all match.</p>
      {confirmDialog}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm" data-testid="gst-rules">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>For</th>
              <th className={cn(th, 'text-right')}>Priority</th>
              <th className={th}>Supply</th>
              <th className={th}>Party</th>
              <th className={th}>Party state</th>
              <th className={th}>Our GSTIN</th>
              <th className={th}>Template</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {data.rules.map((r) => (
              <tr key={r.id} className={cn('border-b border-border/60 last:border-0', !r.isActive && 'text-muted-foreground')}>
                <td className={td}>{r.kind === 'SALES' ? 'Sales' : 'Purchases'}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{r.priority}</td>
                <td className={td}>{SUPPLY_LABEL[r.supply]}</td>
                <td className={td}>{PARTY_LABEL[r.partyRegistered]}</td>
                <td className={td}>{r.partyStateCode ?? 'Any'}</td>
                <td className={cn(td, 'font-mono text-xs')}>{r.registrationGstin ?? 'Any'}</td>
                <td className={td}>{r.templateName}</td>
                <td className="py-1.5 text-right">
                  {canEdit ? (
                    <Button size="sm" variant="ghost" aria-label={`Remove rule ${r.priority} ${r.templateName}`} disabled={remove.isPending} onClick={() => void onRemove(r)}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3" data-testid="add-rule">
          <label className="space-y-1 text-sm">
            <span className={caption}>For</span>
            <select
              aria-label="Rule for"
              className={cn(selectClass, 'w-32')}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as TaxKind);
                setTemplateId('');
              }}
            >
              <option value="SALES">Sales</option>
              <option value="PURCHASE">Purchases</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Priority</span>
            <Input aria-label="Rule priority" inputMode="numeric" className="w-20" value={priority} onChange={(e) => setPriority(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Supply</span>
            <select aria-label="Rule supply" className={cn(selectClass, 'w-36')} value={supply} onChange={(e) => setSupply(e.target.value)}>
              {Object.entries(SUPPLY_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Party</span>
            <select aria-label="Rule party" className={cn(selectClass, 'w-44')} value={party} onChange={(e) => setParty(e.target.value)}>
              {Object.entries(PARTY_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Party state code</span>
            <Input aria-label="Rule party state" inputMode="numeric" className="w-24" maxLength={2} value={state} onChange={(e) => setState(e.target.value.replace(/\D/g, ''))} placeholder="Any" />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Template</span>
            <select aria-label="Rule template" className={cn(selectClass, 'w-56')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Choose…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={add} disabled={!templateId || priority === '' || (state !== '' && state.length !== 2) || create.isPending}>
            Add rule
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function PreviewCalculator({ data }: { data: GstOverview }) {
  const preview = useTaxPreview();
  // Without the books no rule can match and no template has accounts, which is not a fault to report.
  const hasBooks = data.booksSetUp !== false;
  const [kind, setKind] = useState<TaxKind>('SALES');
  const [shopId, setShopId] = useState(data.shops[0]?.id ?? '');
  const [partyGstin, setPartyGstin] = useState('');
  const [partyState, setPartyState] = useState('');
  const [hsn, setHsn] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [price, setPrice] = useState('');
  const [result, setResult] = useState<TaxPreview | null>(null);
  const run = () =>
    preview.mutate(
      { kind, shopId, partyGstin: partyGstin.trim() || undefined, partyStateCode: partyState || undefined, lines: [{ hsnCode: hsn || undefined, quantity: Number(quantity), unitPrice: Number(price) }] },
      { onSuccess: setResult, onError: fail('Could not work out the tax') },
    );
  const line = result?.lines[0];
  return (
    <section className={section} aria-labelledby="gst-preview-heading">
      <h2 id="gst-preview-heading" className="font-semibold">
        Try it
      </h2>
      <p className="text-sm text-muted-foreground">How a sale or purchase would be taxed with these settings (invoices start using them in the next release).</p>
      <div className="flex flex-wrap items-end gap-3" data-testid="gst-preview-form">
        <label className="space-y-1 text-sm">
          <span className={caption}>Document</span>
          <select aria-label="Preview document" className={cn(selectClass, 'w-32')} value={kind} onChange={(e) => setKind(e.target.value as TaxKind)}>
            <option value="SALES">Sale</option>
            <option value="PURCHASE">Purchase</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <select aria-label="Preview shop" className={cn(selectClass, 'w-44')} value={shopId} onChange={(e) => setShopId(e.target.value)}>
            {data.shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Party GSTIN</span>
          <Input aria-label="Preview party GSTIN" className="w-44 font-mono uppercase" maxLength={15} value={partyGstin} onChange={(e) => setPartyGstin(e.target.value.toUpperCase())} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>or state code</span>
          <Input aria-label="Preview party state" inputMode="numeric" className="w-20" maxLength={2} value={partyState} onChange={(e) => setPartyState(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>HSN / SAC</span>
          <Input aria-label="Preview HSN" inputMode="numeric" className="w-28 font-mono" maxLength={8} value={hsn} onChange={(e) => setHsn(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Quantity</span>
          <Input aria-label="Preview quantity" inputMode="decimal" className="w-20" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/[^0-9.]/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Unit price</span>
          <Input aria-label="Preview price" inputMode="decimal" className="w-28" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} />
        </label>
        <Button onClick={run} disabled={!shopId || !(Number(quantity) > 0) || price === '' || preview.isPending}>
          Work out the tax
        </Button>
      </div>
      {result && line ? (
        <div className="space-y-1 text-sm" data-testid="gst-preview-result">
          <p>
            {result.supply === 'INTER_STATE' ? 'Out-of-state' : 'In-state'} ({result.ownStateCode ?? '?'} → {result.partyStateCode ?? 'same state'}) ·{' '}
            {hasBooks ? <>{result.template ? result.template.name : <span className="text-destructive">no rule matches</span>} · </> : null}rate {line.gstRate}% from{' '}
            {line.rateSource === 'HSN' ? `HSN ${line.hsnCode} (${line.rateName})` : line.rateSource === 'NONE' ? 'nowhere (no HSN entry)' : line.rateSource.toLowerCase()}
          </p>
          <p className="tabular-nums">
            Taxable {line.taxable}
            {Number(line.cgst) || Number(line.sgst) ? ` · CGST ${line.cgst} · SGST ${line.sgst}` : ''}
            {Number(line.igst) ? ` · IGST ${line.igst}` : ''}
            {Number(line.cess) ? ` · Cess ${line.cess}` : ''} · Total {line.lineValue}
          </p>
          {hasBooks && result.missingComponents.length ? <p className="text-destructive">The template has no account for {result.missingComponents.join(', ')}.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export default GstSetupPage;
