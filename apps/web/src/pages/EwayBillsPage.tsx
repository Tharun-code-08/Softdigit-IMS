import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { FileSpreadsheet, Plus, Send, Truck, XCircle, Download } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, KpiCard, EmptyState, LoadingSkeleton } from '@/components/shared';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useEwayBills,
  useEwayBillStats,
  useGenerateEwayBill,
  useCancelEwayBill,
  type EwayBill,
  type EwayBillStatus,
} from '@/hooks/use-eway-bills';
import { useModuleUsable } from '@/hooks/use-module-config';
import { HandmadeEwayBillForm } from '@/components/eway-bills/HandmadeEwayBillForm';
import { EwayBillPortalActions } from '@/components/eway-bills/EwayBillPortalActions';
import { exportPortOf } from '@/lib/eway-bill-port';

const TABS: { key: EwayBillStatus | 'ALL'; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'DRAFT', label: 'Draft' },
  { key: 'GENERATED', label: 'Generated' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

function inr(value: string | number | null | undefined): string {
  const n = typeof value === 'string' ? Number(value) : value ?? 0;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n || 0);
}

function fmtDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function EwayBillsPage({ createOnly = false }: { createOnly?: boolean }) {
  const navigate = useNavigate();
  // E-way bills stand on their own; making one from an invoice needs invoices switched on.
  const invoicesUsable = useModuleUsable()('invoices');
  const [tab, setTab] = useState<EwayBillStatus | 'ALL'>('ALL');
  const { data: bills = [], isLoading } = useEwayBills(tab === 'ALL' ? undefined : tab);
  const { data: stats } = useEwayBillStats();
  const generateBill = useGenerateEwayBill();
  const cancelBill = useCancelEwayBill();

  const [active, setActive] = useState<EwayBill | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [portalNumber, setPortalNumber] = useState('');
  const [portalValidUpto, setPortalValidUpto] = useState('');

  async function handleDownloadPdf() {
    if (!active) return;
    try {
      const accessToken = useAuthStore.getState().accessToken;
      if (!accessToken) {
        toast.error('Not authenticated');
        return;
      }

      const url = `/api/v1/eway-bills/${active.id}/pdf`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
        credentials: 'include',
      });

      if (!response.ok) {
        const text = await response.text();
        console.error('[EwayBillsPDF] Error response:', text);
        throw new Error(`HTTP ${response.status}: ${text}`);
      }

      const blob = await response.blob();

      if (blob.size === 0) {
        throw new Error('PDF is empty');
      }

      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = `eway-bill-${active.ewayBillNumber || active.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(downloadUrl);
      document.body.removeChild(a);
      toast.success('PDF downloaded');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      toast.error(`Failed to download PDF: ${message}`);
      console.error('[EwayBillsPDF] Error:', error);
    }
  }

  async function handleGenerate(bill: EwayBill) {
    const ewayBillNumber = portalNumber.replace(/\s/g, '');
    if (!/^\d{12}$/.test(ewayBillNumber)) {
      toast.error('Enter the 12-digit EWB number issued by the e-way bill portal.');
      return;
    }
    try {
      await generateBill.mutateAsync({
        id: bill.id,
        ewayBillNumber,
        validUpto: portalValidUpto ? new Date(portalValidUpto).toISOString() : undefined,
      });
      toast.success('E-way bill number recorded');
      setActive(null);
      setPortalNumber('');
      setPortalValidUpto('');
    } catch (err) {
      const data = (err as { response?: { data?: { message?: string | string[]; error?: { message?: string } } } })
        .response?.data;
      const message = data?.error?.message ?? (Array.isArray(data?.message) ? data?.message[0] : data?.message);
      toast.error(message ?? 'Could not record the e-way bill number.');
    }
  }

  async function handleCancel() {
    if (!active) return;
    if (!cancelReason.trim()) {
      toast.error('A cancellation reason is required.');
      return;
    }
    try {
      await cancelBill.mutateAsync({ id: active.id, reason: cancelReason.trim() });
      toast.success('E-way bill cancelled');
      setActive(null);
      setCancelReason('');
    } catch {
      toast.error('Could not cancel e-way bill.');
    }
  }

  // ---- Full-page create view (route: /eway-bills/new): the hand-made form (go-live gate 2) ----
  if (createOnly) {
    return (
      <AppLayout active="E-Way Bills">
        <HandmadeEwayBillForm invoicesUsable={invoicesUsable} onCreated={() => navigate('/eway-bills')} onCancel={() => navigate('/eway-bills')} />
      </AppLayout>
    );
  }

  // ---- List view ----
  return (
    <AppLayout active="E-Way Bills">
      <PageHeader title="E-way bills" description="Prepare e-way bills, record the EWB number from the GST portal, and track validity.">
        <Button onClick={() => navigate('/eway-bills/new')}>
          <Plus className="mr-2 h-4 w-4" />
          New e-way bill
        </Button>
      </PageHeader>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="Draft" value={stats?.draft ?? 0} accent="bg-slate-400" icon={<FileSpreadsheet className="h-5 w-5" />} />
        <KpiCard label="Generated" value={stats?.generated ?? 0} accent="bg-emerald-500" icon={<Send className="h-5 w-5" />} />
        <KpiCard label="Cancelled" value={stats?.cancelled ?? 0} accent="bg-red-500" icon={<XCircle className="h-5 w-5" />} />
        <KpiCard label="Expired" value={stats?.expired ?? 0} accent="bg-amber-500" icon={<Truck className="h-5 w-5" />} />
      </div>

      <div className="mb-3 flex gap-1 rounded-xl border border-border bg-card p-1 dark:border-slate-800 dark:bg-slate-900 max-md:overflow-x-auto sm:w-fit">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={
              'rounded-lg px-4 py-1.5 text-sm font-medium transition-colors max-md:min-h-10 max-md:flex-1 max-md:px-2 ' +
              (tab === t.key
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted dark:text-muted-foreground dark:hover:bg-slate-800')
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6">
              <LoadingSkeleton />
            </div>
          ) : bills.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="No e-way bills"
              description="Create an e-way bill to document the transport of taxable goods."
              action={
                <Button onClick={() => navigate('/eway-bills/new')}>
                  <Plus className="mr-2 h-4 w-4" />
                  New e-way bill
                </Button>
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>EWB / Document</TableHead>
                  <TableHead>Consignee</TableHead>
                  <TableHead data-mobile-cell="amount" className="text-right">Value</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Valid upto</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bills.map((b) => (
                  <TableRow key={b.id} className="cursor-pointer" onClick={() => setActive(b)}>
                    <TableCell>
                      <div className="font-medium">{b.status === 'DRAFT' ? 'Draft' : b.ewayBillNumber}</div>
                      <div className="text-xs text-muted-foreground">{b.documentNumber}</div>
                    </TableCell>
                    <TableCell>{b.toName}</TableCell>
                    <TableCell className="text-right tabular-nums">{inr(b.totalValue)}</TableCell>
                    <TableCell><StatusBadge status={b.status} /></TableCell>
                    <TableCell>{fmtDate(b.validUpto)}</TableCell>
                    <TableCell className="text-right">
                      {b.status === 'DRAFT' ? (
                        <Button
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActive(b);
                          }}
                        >
                          Record EWB no.
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); setActive(b); }}>
                          View
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Detail sheet */}
      <Sheet open={Boolean(active)} onOpenChange={(open) => { if (!open) { setActive(null); setCancelReason(''); setPortalNumber(''); setPortalValidUpto(''); } }}>
        <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{active && active.status !== 'DRAFT' ? active.ewayBillNumber : 'Draft e-way bill'}</SheetTitle>
            <SheetDescription>{active?.documentNumber}</SheetDescription>
          </SheetHeader>
          {active && (
            <div className="flex flex-1 flex-col gap-4 py-4">
              <dl className="space-y-3 text-sm">
                <DetailRow label="Status" value={<StatusBadge status={active.status} />} />
                {active.provider ? <DetailRow label="Generated through" value={active.provider === 'MOCK' ? 'Mock GST portal (test)' : active.provider} /> : null}
                <DetailRow label="Consignor" value={active.fromName} />
                <DetailRow label="Consignee" value={active.toName} />
                {active.toGstin && <DetailRow label="Consignee GSTIN" value={active.toGstin} />}
                {exportPortOf(active) && <DetailRow label="Port of export" value={<span className="block text-right">{exportPortOf(active)}</span>} />}
                {active.transporterName && <DetailRow label="Transporter" value={active.transporterName} />}
                <DetailRow label="Transport" value={`${active.transportMode}${active.vehicleNumber ? ` · ${active.vehicleNumber}` : ''}`} />
                {active.distanceKm != null && <DetailRow label="Distance" value={`${active.distanceKm} km`} />}
                <DetailRow label="Taxable value" value={inr(active.taxableValue)} />
                <DetailRow label="IGST" value={inr(active.igstValue)} />
                <DetailRow label="Total value" value={inr(active.totalValue)} />
                <DetailRow label="Document date" value={fmtDate(active.documentDate)} />
                {active.validUpto && <DetailRow label="Valid upto" value={fmtDate(active.validUpto)} />}
                {active.status === 'CANCELLED' && active.cancelReason && (
                  <div>
                    <dt className="mb-1 text-muted-foreground">Cancellation reason</dt>
                    <dd className="rounded-lg bg-red-50 dark:bg-red-500/10 p-3 text-red-700 dark:text-red-300 dark:bg-red-950/40 dark:text-red-300">{active.cancelReason}</dd>
                  </div>
                )}
              </dl>

              <EwayBillPortalActions bill={active} onDone={() => setActive(null)} />

              {active.status === 'DRAFT' && (
                <div className="space-y-3 rounded-lg border border-border p-3">
                  <p className="text-xs text-muted-foreground">
                    {active.portal?.enabled ? 'Or, if the GST portal cannot be reached, generate it on ' : 'Generate this e-way bill on '}
                    <a
                      href="https://ewaybillgst.gov.in"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary underline"
                    >
                      ewaybillgst.gov.in
                    </a>
                    , then record the EWB number it issues. Until then this is only a draft and not valid for
                    moving goods.
                  </p>
                  <div className="space-y-1">
                    <Label htmlFor="ewb-number">EWB number</Label>
                    <Input
                      id="ewb-number"
                      inputMode="numeric"
                      maxLength={14}
                      placeholder="12-digit number"
                      value={portalNumber}
                      onChange={(e) => setPortalNumber(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ewb-valid">Valid until (as shown on the portal)</Label>
                    <Input
                      id="ewb-valid"
                      type="datetime-local"
                      value={portalValidUpto}
                      onChange={(e) => setPortalValidUpto(e.target.value)}
                    />
                  </div>
                  <Button className="w-full" onClick={() => void handleGenerate(active)} disabled={generateBill.isPending}>
                    <Send className="mr-2 h-4 w-4" />
                    Record e-way bill number
                  </Button>
                </div>
              )}

              {active.status === 'GENERATED' && (
                <div className="mt-auto space-y-3 border-t border-border pt-4 dark:border-slate-800">
                  <Button
                    className="w-full"
                    onClick={handleDownloadPdf}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Download PDF
                  </Button>
                  {/* One generated through the GST portal is changed and cancelled there (above). */}
                  {!active.provider && (<>
                  <Textarea
                    aria-label="Reason for cancellation"
                    placeholder="Reason for cancellation…"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    rows={2}
                  />
                  <Button
                    variant="outline"
                    className="w-full border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-500/10"
                    onClick={handleCancel}
                    disabled={cancelBill.isPending}
                  >
                    <XCircle className="mr-2 h-4 w-4" />
                    Cancel e-way bill
                  </Button>
                  </>)}
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </AppLayout>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground max-md:min-w-0 max-md:text-right max-md:[overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
