import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { CreatePageLayout } from '@/components/shared';
import { EwayBillFromInvoice } from '@/components/eway-bills/EwayBillFromInvoice';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus, XCircle } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCreateEwayBill, useDispatchFrom, type EwayTransportMode } from '@/hooks/use-eway-bills';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { draftPayload, draftProblems, emptyDraft, emptyLine, lineTotal, stateOfGstin, type DraftField, type DraftLine, type EwayDraft } from '@/lib/eway-draft';
import { PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';
import { useAuthStore } from '@/store/authStore';

/**
 * The hand-made e-way bill (go-live gate 2). The sender is prefilled from the shop's GST registration, the
 * portal's required GSTIN, PIN code and state fields are on the form, line totals work themselves out, and
 * "Create draft" says exactly what is missing instead of doing nothing visible.
 */

const TRANSPORT_MODES: EwayTransportMode[] = ['ROAD', 'RAIL', 'AIR', 'SHIP'];
const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40 aria-[invalid=true]:border-destructive';

function Field({ id, label, error, className, children }: { id: string; label: string; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p id={`${id}-error`} className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function StateSelect({ id, value, onChange, invalid }: { id: string; value: string; onChange: (code: string) => void; invalid?: boolean }) {
  return (
    <select id={id} className={selectClass} value={value} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a state</option>
      {PLACE_OF_SUPPLY_STATES.map((s) => (
        <option key={s.code} value={s.code}>{s.code} · {s.name}</option>
      ))}
    </select>
  );
}

export function HandmadeEwayBillForm({ invoicesUsable, onCreated, onCancel }: { invoicesUsable: boolean; onCreated: () => void; onCancel: () => void }) {
  const user = useAuthStore((s) => s.user);
  const needsShop = !user?.shopId;
  const shops = useShops();
  const [form, setForm] = useState<EwayDraft>(emptyDraft);
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const createBill = useCreateEwayBill();
  // Each refused attempt brings the summary into view: "Create draft" sits in the bar at the bottom.
  const summaryRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (attempt) summaryRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [attempt]);

  // The sender comes from the shop: the user's own, or the one chosen here.
  const dispatch = useDispatchFrom(needsShop ? form.shopId || undefined : undefined, !needsShop || Boolean(form.shopId));
  const prefilledFor = useRef<string | null>(null);
  useEffect(() => {
    const d = dispatch.data;
    if (!d || prefilledFor.current === d.shopId) return;
    prefilledFor.current = d.shopId;
    setForm((p) => ({
      ...p,
      fromName: d.fromName ?? '',
      fromGstin: d.fromGstin ?? '',
      fromAddress: d.fromAddress1 ?? '',
      fromPlace: d.fromPlace ?? '',
      fromPincode: d.fromPincode ?? '',
      fromStateCode: d.fromStateCode ?? '',
    }));
  }, [dispatch.data]);

  const problems = draftProblems(form, { needsShop });
  const err = (f: DraftField) => (tried ? problems.fields[f] : undefined);
  const invalid = (f: DraftField) => (err(f) ? true : undefined);

  const set = <K extends keyof EwayDraft>(key: K, value: EwayDraft[K]) => setForm((p) => ({ ...p, [key]: value }));
  // A GSTIN's first two digits are its state, so typing one fills the state while it is still empty or matched the old GSTIN.
  const setGstin = (side: 'from' | 'to', value: string) =>
    setForm((p) => {
      const gKey = side === 'from' ? 'fromGstin' : 'toGstin';
      const sKey = side === 'from' ? 'fromStateCode' : 'toStateCode';
      const prevState = stateOfGstin(p[gKey]);
      const nextState = stateOfGstin(value);
      const follow = !p[sKey] || p[sKey] === prevState;
      return { ...p, [gKey]: value, ...(follow && nextState ? { [sKey]: nextState } : {}) };
    });
  const setLine = (idx: number, patch: Partial<DraftLine>) =>
    setForm((p) => ({
      ...p,
      items: p.items.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        // The total follows taxable value and GST rate until someone types their own.
        if (('taxableAmount' in patch || 'gstRate' in patch) && !next.totalEdited) next.total = lineTotal(next.taxableAmount, next.gstRate);
        return next;
      }),
    }));

  const handleCreate = async () => {
    setTried(true);
    setServerError(null);
    if (problems.summary.length) {
      setAttempt((n) => n + 1);
      toast.error(problems.summary.length === 1 ? problems.summary[0] : `${problems.summary.length} things to fix before the draft can be saved`);
      return;
    }
    try {
      await createBill.mutateAsync(draftPayload(form));
      toast.success(problems.later.length ? `Draft saved. Before the portal: add ${problems.later.join(' and ')}.` : 'Draft e-way bill created');
      setForm(emptyDraft());
      setTried(false);
      prefilledFor.current = null;
      onCreated();
    } catch (error) {
      const message = getApiErrorMessage(error, 'Could not create the e-way bill');
      setServerError(message);
      setAttempt((n) => n + 1);
      toast.error(message);
    }
  };

  const showSummary = tried && (problems.summary.length > 0 || serverError);

  return (
    <CreatePageLayout
      title="New e-way bill"
      description="Capture the consignment details, then generate it on the GST e-way bill portal and record the EWB number."
      backTo="/eway-bills"
      actionBar={
        <>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => void handleCreate()} disabled={createBill.isPending}>
            {createBill.isPending ? 'Saving…' : 'Create draft'}
          </Button>
        </>
      }
    >
      {invoicesUsable ? <EwayBillFromInvoice onCreated={onCreated} /> : null}

      {showSummary ? (
        <div ref={summaryRef} role="alert" data-testid="eway-draft-problems" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-medium text-destructive">{serverError ? 'The draft was not saved' : 'Fix these before the draft can be saved'}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-destructive">
            {serverError ? <li>{serverError}</li> : null}
            {problems.summary.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Document</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Field id="eway-document-number" label="Document number" error={err('documentNumber')}>
              <Input id="eway-document-number" aria-invalid={invalid('documentNumber')} value={form.documentNumber} onChange={(e) => set('documentNumber', e.target.value)} placeholder="INV-2026-001" />
            </Field>
            <Field id="eway-document-date" label="Document date" error={err('documentDate')}>
              <Input id="eway-document-date" type="date" aria-invalid={invalid('documentDate')} value={form.documentDate} onChange={(e) => set('documentDate', e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Transport</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Field id="eway-transport-mode" label="Transport mode">
              <select id="eway-transport-mode" className={selectClass} value={form.transportMode} onChange={(e) => set('transportMode', e.target.value as EwayTransportMode)}>
                {TRANSPORT_MODES.map((m) => <option key={m} value={m}>{m.charAt(0) + m.slice(1).toLowerCase()}</option>)}
              </select>
            </Field>
            <Field id="eway-transporter" label="Transporter name" className="max-md:min-w-0">
              <Input id="eway-transporter" value={form.transporterName} onChange={(e) => set('transporterName', e.target.value)} placeholder="Transporter / GTA" />
            </Field>
            <Field id="eway-vehicle" label="Vehicle no.">
              <Input id="eway-vehicle" value={form.vehicleNumber} onChange={(e) => set('vehicleNumber', e.target.value)} placeholder="TN01AB1234" />
            </Field>
            <Field id="eway-distance" label="Distance (km)">
              <Input id="eway-distance" type="number" min="0" value={form.distanceKm} onChange={(e) => set('distanceKm', e.target.value)} placeholder="0" />
            </Field>
            <p className="text-xs text-muted-foreground col-span-2">Not needed for the draft. The portal needs the distance, and a vehicle number for road transport.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">From (sender)</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            {needsShop ? (
              <Field id="eway-shop" label="Shop the goods leave from" error={err('shopId')} className="col-span-2">
                <select id="eway-shop" className={selectClass} aria-invalid={invalid('shopId')} value={form.shopId} onChange={(e) => set('shopId', e.target.value)}>
                  <option value="">Choose a shop</option>
                  {(shops.data ?? []).filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.shopName}</option>)}
                </select>
              </Field>
            ) : null}
            <Field id="eway-from-name" label="Name" error={err('fromName')} className="col-span-2">
              <Input id="eway-from-name" aria-invalid={invalid('fromName')} value={form.fromName} onChange={(e) => set('fromName', e.target.value)} placeholder="Your business name" />
            </Field>
            <Field id="eway-from-gstin" label="GSTIN" error={err('fromGstin')} className="max-sm:col-span-2">
              <Input id="eway-from-gstin" aria-invalid={invalid('fromGstin')} className="font-mono uppercase" value={form.fromGstin} onChange={(e) => setGstin('from', e.target.value)} placeholder="29ABCDE1234F1Z5" maxLength={15} />
            </Field>
            <Field id="eway-from-state" label="State" error={err('fromStateCode')} className="max-sm:col-span-2">
              <StateSelect id="eway-from-state" value={form.fromStateCode} onChange={(v) => set('fromStateCode', v)} invalid={invalid('fromStateCode')} />
            </Field>
            <Field id="eway-from-address" label="Address" className="col-span-2">
              <Input id="eway-from-address" value={form.fromAddress} onChange={(e) => set('fromAddress', e.target.value)} placeholder="Where the goods leave from" />
            </Field>
            <Field id="eway-from-place" label="City">
              <Input id="eway-from-place" value={form.fromPlace} onChange={(e) => set('fromPlace', e.target.value)} />
            </Field>
            <Field id="eway-from-pincode" label="PIN code" error={err('fromPincode')}>
              <Input id="eway-from-pincode" inputMode="numeric" maxLength={6} aria-invalid={invalid('fromPincode')} value={form.fromPincode} onChange={(e) => set('fromPincode', e.target.value.replace(/\D/g, ''))} placeholder="560001" />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">To (receiver)</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Field id="eway-to-name" label="Name" error={err('toName')} className="col-span-2">
              <Input id="eway-to-name" aria-invalid={invalid('toName')} value={form.toName} onChange={(e) => set('toName', e.target.value)} placeholder="Customer name" />
            </Field>
            <Field id="eway-to-gstin" label="GSTIN" error={err('toGstin')} className="max-sm:col-span-2">
              <Input id="eway-to-gstin" aria-invalid={invalid('toGstin')} className="font-mono uppercase" value={form.toGstin} onChange={(e) => setGstin('to', e.target.value)} placeholder="Empty if unregistered" maxLength={15} />
            </Field>
            <Field id="eway-to-state" label="State" error={err('toStateCode')} className="max-sm:col-span-2">
              <StateSelect id="eway-to-state" value={form.toStateCode} onChange={(v) => set('toStateCode', v)} invalid={invalid('toStateCode')} />
            </Field>
            <Field id="eway-to-address" label="Address" className="col-span-2">
              <Input id="eway-to-address" value={form.toAddress} onChange={(e) => set('toAddress', e.target.value)} placeholder="Delivery address" />
            </Field>
            <Field id="eway-to-place" label="City">
              <Input id="eway-to-place" value={form.toPlace} onChange={(e) => set('toPlace', e.target.value)} />
            </Field>
            <Field id="eway-to-pincode" label="PIN code" error={err('toPincode')}>
              <Input id="eway-to-pincode" inputMode="numeric" maxLength={6} aria-invalid={invalid('toPincode')} value={form.toPincode} onChange={(e) => set('toPincode', e.target.value.replace(/\D/g, ''))} placeholder="400001" />
            </Field>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Lines</CardTitle>
              <Button size="sm" variant="outline" onClick={() => set('items', [...form.items, emptyLine()])}>
                <Plus className="mr-1 h-4 w-4" /> Add line
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="hidden grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_auto] gap-2 text-xs font-medium text-muted-foreground md:grid">
                <span>Product</span><span>HSN</span><span>Qty</span><span>Taxable value</span><span>GST %</span><span>Total</span><span className="w-9" />
              </div>
              {form.items.map((item, idx) => {
                const lineErrors = tried ? problems.lines[idx] : undefined;
                return (
                  <div key={idx} className="space-y-1 max-md:border-b max-md:pb-3 max-md:last-of-type:border-0" data-testid={`eway-line-${idx}`}>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_auto]">
                      <Input className="col-span-2 md:col-span-1" aria-label={`Line ${idx + 1} product`} placeholder="Product name" value={item.productName} onChange={(e) => setLine(idx, { productName: e.target.value })} />
                      <div className="min-w-0 md:contents">
                        <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">HSN</span>
                        <Input aria-label={`Line ${idx + 1} HSN`} placeholder="HSN" inputMode="numeric" value={item.hsnCode} onChange={(e) => setLine(idx, { hsnCode: e.target.value.trim() })} />
                      </div>
                      <div className="min-w-0 md:contents">
                        <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">Qty</span>
                        <Input aria-label={`Line ${idx + 1} quantity`} type="number" min="0" placeholder="Qty" value={item.quantity} onChange={(e) => setLine(idx, { quantity: e.target.value })} />
                      </div>
                      <div className="min-w-0 md:contents">
                        <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">Taxable value</span>
                        <Input aria-label={`Line ${idx + 1} taxable value`} type="number" min="0" placeholder="Taxable" value={item.taxableAmount} onChange={(e) => setLine(idx, { taxableAmount: e.target.value })} />
                      </div>
                      <div className="min-w-0 md:contents">
                        <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">GST %</span>
                        <Input aria-label={`Line ${idx + 1} GST rate`} type="number" min="0" placeholder="GST%" value={item.gstRate} onChange={(e) => setLine(idx, { gstRate: e.target.value })} />
                      </div>
                      <div className="min-w-0 md:contents">
                        <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">Total</span>
                        <Input aria-label={`Line ${idx + 1} total`} type="number" min="0" placeholder="Total" value={item.total} onChange={(e) => setLine(idx, { total: e.target.value, totalEdited: e.target.value.trim() !== '' })} />
                      </div>
                      <Button size="sm" variant="ghost" className="justify-self-end max-md:self-end max-md:disabled:hidden" aria-label={`Remove line ${idx + 1}`} onClick={() => set('items', form.items.filter((_, i) => i !== idx))} disabled={form.items.length === 1}>
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                    {lineErrors ? <p className="text-xs text-destructive">Line {idx + 1} needs {lineErrors.join(', ')}</p> : null}
                  </div>
                );
              })}
              <p className="text-xs text-muted-foreground">The total is the taxable value plus GST unless you enter your own. Empty lines are left out.</p>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-3"><CardTitle className="text-base">Remarks</CardTitle></CardHeader>
          <CardContent>
            <Textarea aria-label="Remarks" value={form.remarks} onChange={(e) => set('remarks', e.target.value)} rows={3} placeholder="Optional notes" />
          </CardContent>
        </Card>
      </div>
    </CreatePageLayout>
  );
}
