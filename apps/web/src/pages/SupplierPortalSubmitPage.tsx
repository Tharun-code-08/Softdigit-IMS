import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  FileText,
  Send,
  ShieldCheck,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';
import { portalGet, portalPost } from '@/lib/portal-api';

type Step = 1 | 2 | 3 | 4;

type PortalSession = {
  supplier: { supplierName: string; email: string | null };
  rfq: PortalRfq;
};

type PortalRfq = {
  id: string;
  rfqNumber: string;
  title: string;
  items: Array<{
    id: string;
    quantity: string | number;
    uom: string;
    specifications?: string | null;
    description?: string | null;
    product?: { productCode: string; description: string } | null;
  }>;
};

type QuoteLine = {
  rfqItemId: string;
  label: string;
  qty: number;
  uom: string;
  unitPrice: string;
};

const STEPS = [
  { n: 1, label: 'Verify' },
  { n: 2, label: 'Review RFQ' },
  { n: 3, label: 'Submit Quote' },
  { n: 4, label: 'Done' },
] as const;

function Stepper({ current }: { current: Step }) {
  const currentLabel = STEPS.find((s) => s.n === current)?.label;
  return (
    <>
    <ol aria-label="Quote submission progress" className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 pt-6 pb-2 sm:pb-6">
      {STEPS.map((s, idx) => {
        const done = current > s.n;
        const active = current === s.n;
        return (
          <li key={s.n} className="flex flex-1 max-md:last:flex-none items-center" aria-current={active ? 'step' : undefined}>
            <div className="flex flex-col items-center gap-1">
              <div
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-semibold transition',
                  done && 'border-primary bg-primary text-primary-foreground',
                  active && !done && 'border-primary bg-card text-primary',
                  !done && !active && 'border-border bg-card text-muted-foreground',
                )}
              >
                {done ? <Check className="h-4 w-4" /> : s.n}
              </div>
              <span
                className={cn(
                  'sr-only text-[11px] font-medium uppercase tracking-wide sm:not-sr-only sm:block',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                {s.label}
              </span>
            </div>
            {idx < STEPS.length - 1 ? (
              <div
                className={cn(
                  'mx-2 h-0.5 flex-1',
                  done ? 'bg-primary' : 'bg-slate-200 dark:bg-slate-800',
                )}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
    {/* Step names are hidden under the circles on phones: name the current one here. */}
    <p aria-hidden="true" className="pb-4 text-center text-xs font-medium text-muted-foreground sm:hidden">
      Step {current} of {STEPS.length} · <span className="text-primary">{currentLabel}</span>
    </p>
    </>
  );
}

export function SupplierPortalSubmitPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const presetRfqId = searchParams.get('rfq') ?? '';

  const [step, setStep] = useState<Step>(1);
  const [email, setEmail] = useState('');
  const [linkSent, setLinkSent] = useState(false);
  const [supplierName, setSupplierName] = useState<string | null>(null);
  const [rfq, setRfq] = useState<PortalRfq | null>(null);
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [leadTimeDays, setLeadTimeDays] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmation, setConfirmation] = useState<{
    referenceCode: string;
    totalValue: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const grandTotal = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const qty = line.qty;
        const price = Number(line.unitPrice) || 0;
        return sum + qty * price;
      }, 0),
    [lines],
  );

  // The emailed link carries a signed token: it opens the RFQ directly.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    portalGet<PortalSession>('/supplier-portal/session', { token })
      .then((session) => {
        if (cancelled) return;
        setSupplierName(session.supplier.supplierName);
        setRfq(session.rfq);
        setLines(
          session.rfq.items.map((item) => ({
            rfqItemId: item.id,
            label: item.product
              ? `${item.product.productCode} — ${item.product.description}`
              : item.description ?? 'Item',
            qty: Number(item.quantity),
            uom: item.uom,
            unitPrice: '',
          })),
        );
        setStep(2);
      })
      .catch((e) => {
        if (!cancelled) setLinkError(e instanceof Error ? e.message : 'This link is invalid or has expired.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleRequestLink() {
    setLoading(true);
    try {
      await portalPost('/supplier-portal/request-link', {
        email: email.trim(),
        rfqId: presetRfqId || undefined,
      });
      setLinkSent(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not send the link');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit() {
    if (!token || !rfq) return;
    const priced = lines.filter((l) => Number(l.unitPrice) > 0);
    if (priced.length === 0) {
      toast.error('Enter a unit price for at least one line');
      return;
    }
    setLoading(true);
    try {
      const result = await portalPost<{ referenceCode: string; totalValue: number }>(
        '/supplier-portal/quotes',
        {
          token,
          leadTimeDays: leadTimeDays ? Number(leadTimeDays) : undefined,
          notes: notes.trim() || undefined,
          items: priced.map((l) => ({
            rfqItemId: l.rfqItemId,
            unitPrice: Number(l.unitPrice),
          })),
        },
      );
      setConfirmation(result);
      setStep(4);
      toast.success('Quote submitted');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to submit quote');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-muted">
      <header className="bg-linear-to-r from-slate-800 to-slate-900 px-4 py-4 text-white shadow-md">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-white">SoftdigitIMS</span>
            <span className="text-[11px] text-slate-300">Supplier Portal</span>
          </div>
        </div>
      </header>

      <Stepper current={step} />

      <main className="mx-auto max-w-2xl px-4 pb-12">
        {step === 1 && (
          <div className="rounded-2xl border border-border bg-card p-6 shadow-xs max-md:p-4">
            <div className="mb-6 flex flex-col items-center text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-primary">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <h1 className="text-xl font-semibold text-foreground">
                {token && loading ? 'Opening your RFQ…' : 'Get your quotation link'}
              </h1>
              <p role={linkError ? 'alert' : undefined} className={cn('mt-1 text-sm', linkError ? 'text-red-700 dark:text-red-300' : 'text-muted-foreground')}>
                {linkError ??
                  'Enter the email address the buyer has on file. We will email you a secure link to each open RFQ.'}
              </p>
            </div>
            {linkSent ? (
              <p role="status" className="rounded-lg bg-muted px-4 py-3 text-center text-sm text-foreground">
                If {email.trim()} belongs to an invited supplier, a link is on its way. Check your inbox (and
                spam folder).
              </p>
            ) : (
              <>
                <div className="space-y-1">
                  <Label htmlFor="supplier-link-email">Email address</Label>
                  <Input
                    id="supplier-link-email"
                    type="email"
                    autoComplete="email"
                    placeholder="supplier@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <Button className="mt-6 w-full" disabled={loading || !email.trim()} onClick={handleRequestLink}>
                  {loading ? 'Sending…' : 'Email me a link'}
                </Button>
              </>
            )}
          </div>
        )}

        {step === 2 && rfq && (
          <div className="rounded-2xl border border-border bg-card p-6 shadow-xs max-md:p-4">
            <div className="mb-4 flex flex-col items-center text-center">
              <FileText className="mb-2 h-10 w-10 text-primary" />
              <h1 className="text-xl font-semibold">Review RFQ details</h1>
              <p className="text-sm text-muted-foreground">Confirm items before pricing your quote</p>
            </div>
            <div className="mb-4 rounded-xl bg-muted px-4 py-3 text-center">
              <p className="font-semibold text-foreground">
                {rfq.rfqNumber} — {rfq.title}
              </p>
              {supplierName && <p className="text-sm text-muted-foreground">{supplierName}</p>}
            </div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Requested items
            </p>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2">Unit</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.rfqItemId} className="border-t">
                      <td className="px-3 py-2 font-medium">{line.label}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{line.qty}</td>
                      <td className="px-3 py-2 text-muted-foreground">{line.uom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-6 flex justify-between max-md:[&>button]:w-full max-md:[&>span]:hidden">
              <span />
              <Button onClick={() => setStep(3)}>Proceed to quote</Button>
            </div>
          </div>
        )}

        {step === 3 && rfq && (
          <div className="rounded-2xl border border-border bg-card p-6 shadow-xs max-md:p-4">
            <div className="mb-4 flex flex-col items-center text-center">
              <Send className="mb-2 h-10 w-10 text-primary" />
              <h1 className="text-xl font-semibold">Submit your quote</h1>
              <p className="text-sm text-muted-foreground">Enter unit pricing for each line</p>
            </div>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Item</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Unit price</th>
                    <th className="px-3 py-2 text-right" data-mobile-cell="amount">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => {
                    const lineTotal = line.qty * (Number(line.unitPrice) || 0);
                    return (
                      <tr key={line.rfqItemId} className="border-t">
                        <td className="px-3 py-2">{line.label}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{line.qty}</td>
                        <td className="px-3 py-2">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            aria-label={`Unit price for ${line.label}`}
                            className="h-8 min-w-24 text-right text-xs"
                            value={line.unitPrice}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, unitPrice: e.target.value } : row,
                                ),
                              )
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          ₹{lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted font-semibold">
                    <td colSpan={3} className="px-3 py-2 text-right">
                      Grand total
                    </td>
                    <td className="px-3 py-2 text-right text-primary">
                      ₹{grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="supplier-lead-time" className="text-xs">Lead time (days)</Label>
                <Input
                  id="supplier-lead-time"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  className="h-9"
                  value={leadTimeDays}
                  onChange={(e) => setLeadTimeDays(e.target.value)}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="supplier-notes" className="text-xs">Additional notes</Label>
                <Textarea id="supplier-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
            </div>
            <div className="mt-6 flex justify-between max-md:gap-2 max-md:[&>button:last-child]:flex-1">
              <Button variant="ghost" onClick={() => setStep(2)}>
                Back
              </Button>
              <Button disabled={loading} onClick={handleSubmit}>
                {loading ? 'Submitting…' : 'Submit quote'}
              </Button>
            </div>
          </div>
        )}

        {step === 4 && confirmation && (
          <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-xs">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Check className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-semibold text-foreground">Quote submitted!</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Your quote has been submitted successfully.
            </p>
            <div className="mx-auto mt-6 max-w-sm rounded-xl bg-muted px-4 py-4 text-left">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Reference number
              </p>
              <p className="text-lg font-bold text-foreground">{confirmation.referenceCode}</p>
              <hr className="my-3 border-border" />
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Total quote value
              </p>
              <p className="text-lg font-bold text-primary">
                ₹{confirmation.totalValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </p>
            </div>
            <p className="mx-auto mt-6 max-w-md text-xs text-muted-foreground">
              The procurement team will review your submission. Save your reference number for
              follow-up.
            </p>
          </div>
        )}
      </main>

      <footer className="pb-8 text-center text-xs text-muted-foreground">
        Powered by SoftdigitIMS · Supplier Portal
      </footer>
    </div>
  );
}
