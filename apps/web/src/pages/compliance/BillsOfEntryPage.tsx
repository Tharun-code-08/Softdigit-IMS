import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useGlAccounts, type GlAccount } from '@/hooks/accounting/use-accounting-status';
import {
  importIgst,
  useBillOfEntry,
  useBillOfEntryDraft,
  useBillsOfEntry,
  useCreateBillOfEntry,
  useVoidBillOfEntry,
  type BillOfEntry,
  type BillOfEntryDraft,
} from '@/hooks/compliance/use-bills-of-entry';
import { ALLOWED_GST_RATES } from '@/hooks/compliance/use-gst';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from '../accounting/format-date';

/**
 * Bills of entry (accounting roadmap 9.4): the customs documents for imported goods. Each records the customs duty,
 * IGST and cess paid; the IGST and cess are input tax credit (GSTR-3B 4(A)(1)) and the duty is a cost. Recorded from an
 * import bill (?bill=) its lines start from the bill's; ?record= opens one.
 */

type Line = { description: string; hsnCode: string; quantity: string; uom: string; assessableValue: string; customsDuty: string; gstRate: string; igst: string; cess: string; itc: boolean };

const blankLine = (): Line => ({ description: '', hsnCode: '', quantity: '', uom: '', assessableValue: '', customsDuty: '', gstRate: '', igst: '', cess: '', itc: true });
const n = (v: string) => (v.trim() === '' ? 0 : Number(v));
const today = () => new Date().toISOString().slice(0, 10);

/** A line's IGST: the bill of entry's own when given, else its rate on the assessable value plus the duty. */
export function lineIgst(line: Pick<Line, 'assessableValue' | 'customsDuty' | 'gstRate' | 'igst'>): number {
  return line.igst.trim() !== '' ? n(line.igst) : importIgst(n(line.assessableValue), n(line.customsDuty), n(line.gstRate));
}

export function billOfEntryTotals(lines: Line[]) {
  const sum = (pick: (l: Line) => number) => Math.round(lines.reduce((s, l) => s + pick(l), 0) * 100) / 100;
  const assessable = sum((l) => n(l.assessableValue));
  const duty = sum((l) => n(l.customsDuty));
  const igst = sum(lineIgst);
  const cess = sum((l) => n(l.cess));
  return { assessable, duty, igst, cess, total: Math.round((duty + igst + cess) * 100) / 100 };
}

const dutyAccount = (a: GlAccount) => !a.isGroup && a.isActive && !a.isFrozen && (a.rootType === 'EXPENSE' || a.rootType === 'ASSET') && !['RECEIVABLE', 'PAYABLE', 'BANK', 'CASH', 'TAX', 'STOCK', 'STOCK_RECEIVED_NOT_BILLED', 'TEMPORARY'].includes(a.accountType ?? '');
/** Where customs is paid from or owed, as the API allows: a bank or cash account, or a liability account with no account type. */
const payableAccount = (a: GlAccount) => !a.isGroup && a.isActive && !a.isFrozen && (a.accountType === 'BANK' || a.accountType === 'CASH' || (a.rootType === 'LIABILITY' && !a.accountType));

function linesFromDraft(draft: BillOfEntryDraft): Line[] {
  return draft.lines.map((l) => ({
    description: l.description ?? '',
    hsnCode: l.hsnCode ?? '',
    quantity: l.quantity,
    uom: l.uom,
    assessableValue: l.assessableValue,
    customsDuty: '',
    gstRate: String(Number(l.gstRate)),
    igst: '',
    cess: '',
    itc: true,
  }));
}

function BillOfEntryForm({ billId, onDone, onCancel }: { billId: string | null; onDone: (id: string) => void; onCancel: () => void }) {
  const user = useAuthStore((s) => s.user);
  const { data: shops = [] } = useShops();
  const { data: accounts = [] } = useGlAccounts();
  const draft = useBillOfEntryDraft(billId);
  const create = useCreateBillOfEntry();
  const [head, setHead] = useState({ shopId: user?.shopId ?? '', number: '', date: today(), portCode: '', sezGstin: '', remarks: '', dutyAccountId: '', payableAccountId: '' });
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [seeded, setSeeded] = useState<string | null>(null);

  // From an import bill: its shop and lines, once.
  useEffect(() => {
    if (draft.data && seeded !== draft.data.supplierBill.id) {
      setSeeded(draft.data.supplierBill.id);
      setHead((h) => ({ ...h, shopId: draft.data!.shopId }));
      if (draft.data.lines.length) setLines(linesFromDraft(draft.data));
    }
  }, [draft.data, seeded]);

  const dutyOptions = useMemo(() => accounts.filter(dutyAccount), [accounts]);
  const payableOptions = useMemo(() => accounts.filter(payableAccount), [accounts]);
  const defaultDuty = accounts.find((a) => a.templateKey === 'customs_duty' && dutyAccount(a))?.id ?? '';
  const defaultPayable = accounts.find((a) => a.templateKey === 'customs_duty_payable' && payableAccount(a))?.id ?? '';
  const dutyId = head.dutyAccountId || defaultDuty;
  const payableId = head.payableAccountId || defaultPayable;
  const usesAccounts = accounts.length > 0;
  const set = (i: number, patch: Partial<Line>) => setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const totals = billOfEntryTotals(lines);

  const problem = !head.shopId
    ? 'Choose the importing shop'
    : !/^\d{1,8}$/.test(head.number.trim())
      ? 'Give the bill of entry number (the digits customs gave)'
      : !/^[A-Za-z0-9]{6}$/.test(head.portCode.trim())
        ? 'Give the port code (6 letters or digits, e.g. INMAA1)'
        : lines.some((l) => !l.description.trim() || !(n(l.assessableValue) > 0) || l.gstRate === '')
          ? 'Every line needs a description, an assessable value and a GST rate'
          : usesAccounts && (!dutyId || !payableId)
            ? 'Choose the duty account and the account customs was paid from or is owed in'
            : null;

  const save = () =>
    create.mutate(
      {
        shopId: head.shopId,
        number: head.number.trim(),
        date: head.date,
        portCode: head.portCode.trim().toUpperCase(),
        ...(billId ? { supplierBillId: billId } : {}),
        ...(head.sezGstin.trim() ? { sezGstin: head.sezGstin.trim().toUpperCase() } : {}),
        ...(head.remarks.trim() ? { remarks: head.remarks.trim() } : {}),
        ...(usesAccounts ? { dutyAccountId: dutyId, payableAccountId: payableId } : {}),
        lines: lines.map((l) => ({
          description: l.description.trim(),
          ...(l.hsnCode.trim() ? { hsnCode: l.hsnCode.trim() } : {}),
          ...(n(l.quantity) > 0 ? { quantity: n(l.quantity), uom: l.uom.trim() || undefined } : {}),
          assessableValue: n(l.assessableValue),
          customsDuty: n(l.customsDuty),
          gstRate: n(l.gstRate),
          ...(l.igst.trim() !== '' ? { igst: n(l.igst) } : {}),
          ...(n(l.cess) > 0 ? { cess: n(l.cess) } : {}),
          ...(l.itc ? {} : { itcEligible: false }),
        })),
      },
      {
        onSuccess: (boe) => {
          toast.success(`Bill of entry ${boe.number} recorded`);
          onDone(boe.id);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not record the bill of entry')),
      },
    );

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-4" aria-labelledby="boe-form-heading" data-testid="boe-form">
      <div>
        <h2 id="boe-form-heading" className="font-semibold">
          Record a bill of entry
        </h2>
        <p className="text-sm text-muted-foreground">
          {draft.data
            ? `For the goods on supplier bill ${draft.data.supplierBill.billNumber} from ${draft.data.supplier.supplierName}. The values start from the bill's, in rupees: give the ones customs assessed.`
            : 'As customs gave it: the number, date and port, and per item the assessable value, the customs duty and the IGST rate.'}
        </p>
        {draft.error ? <p role="alert" className="mt-1 text-sm text-destructive">{getApiErrorMessage(draft.error, 'Could not read the supplier bill')}</p> : null}
        {draft.data?.billsOfEntry.length ? (
          <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">
            Already recorded for this bill: {draft.data.billsOfEntry.map((b) => `${b.number} (${formatDate(b.date)})`).join(', ')}.
          </p>
        ) : null}
      </div>

      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="boe-shop">Importer</Label>
          <ChoiceSelect
            id="boe-shop"
            aria-label="Importer"
            emptyLabel="Choose…"
            value={head.shopId}
            onValueChange={(next) => setHead((h) => ({ ...h, shopId: next }))}
            options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="boe-number">Bill of entry number</Label>
          <Input id="boe-number" inputMode="numeric" placeholder="4567890" value={head.number} onChange={(e) => setHead((h) => ({ ...h, number: e.target.value }))} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="boe-date">Date</Label>
          <Input id="boe-date" type="date" value={head.date} max={today()} onChange={(e) => setHead((h) => ({ ...h, date: e.target.value }))} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="boe-port">Port code</Label>
          <Input id="boe-port" placeholder="INMAA1" maxLength={6} value={head.portCode} onChange={(e) => setHead((h) => ({ ...h, portCode: e.target.value.toUpperCase() }))} />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="boe-sez">SEZ supplier&apos;s GSTIN (goods from an SEZ unit only)</Label>
          <Input id="boe-sez" maxLength={15} value={head.sezGstin} onChange={(e) => setHead((h) => ({ ...h, sezGstin: e.target.value.toUpperCase() }))} />
        </div>
        {usesAccounts ? (
          <>
            <div className="space-y-1">
              <Label htmlFor="boe-duty-account">Duty charged to</Label>
              <ChoiceSelect
                id="boe-duty-account"
                aria-label="Duty charged to"
                emptyLabel="Choose…"
                value={dutyId}
                onValueChange={(next) => setHead((h) => ({ ...h, dutyAccountId: next }))}
                options={dutyOptions.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="boe-payable-account">Paid from or owed in</Label>
              <ChoiceSelect
                id="boe-payable-account"
                aria-label="Paid from or owed in"
                emptyLabel="Choose…"
                value={payableId}
                onValueChange={(next) => setHead((h) => ({ ...h, payableAccountId: next }))}
                options={payableOptions.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
              />
            </div>
          </>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[60rem] text-sm" data-testid="boe-lines">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th data-mobile-cell="wide" className="px-2 py-2 font-medium">Item</th>
              <th className="px-2 py-2 font-medium">HSN</th>
              <th className="px-2 py-2 font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Assessable value</th>
              <th className="px-2 py-2 text-right font-medium">Customs duty</th>
              <th className="px-2 py-2 font-medium">IGST %</th>
              <th className="px-2 py-2 text-right font-medium">IGST</th>
              <th className="px-2 py-2 text-right font-medium">Cess</th>
              <th className="px-2 py-2 font-medium">Credit</th>
              <th data-mobile-cell="corner" className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b border-border/60 last:border-0 align-top">
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} item`} className="min-w-48" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} HSN`} className="w-24" value={l.hsnCode} onChange={(e) => set(i, { hsnCode: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} quantity`} className="w-20" inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} assessable value`} className="w-32 text-right" inputMode="decimal" value={l.assessableValue} onChange={(e) => set(i, { assessableValue: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} customs duty`} className="w-28 text-right" inputMode="decimal" value={l.customsDuty} onChange={(e) => set(i, { customsDuty: e.target.value })} /></td>
                <td className="px-2 py-1.5">
                  <ChoiceSelect
                    aria-label={`Line ${i + 1} IGST rate`}
                    emptyLabel="—"
                    value={l.gstRate}
                    onValueChange={(next) => set(i, { gstRate: next })}
                    options={ALLOWED_GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))}
                  />
                </td>
                <td className="px-2 py-1.5">
                  <Input
                    aria-label={`Line ${i + 1} IGST`}
                    className="w-28 text-right"
                    inputMode="decimal"
                    placeholder={formatAmount(importIgst(n(l.assessableValue), n(l.customsDuty), n(l.gstRate)))}
                    value={l.igst}
                    onChange={(e) => set(i, { igst: e.target.value })}
                  />
                </td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} cess`} className="w-24 text-right" inputMode="decimal" value={l.cess} onChange={(e) => set(i, { cess: e.target.value })} /></td>
                <td className="px-2 py-1.5">
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={l.itc} onChange={(e) => set(i, { itc: e.target.checked })} aria-label={`Line ${i + 1} claim credit`} /> Claim
                  </label>
                </td>
                <td className="px-2 py-1.5">
                  {lines.length > 1 ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setLines((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`}>
                      ×
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setLines((cur) => [...cur, blankLine()])}>
          Add a line
        </Button>
        <p className="text-sm tabular-nums max-md:sticky max-md:top-[112px] max-md:z-20 max-md:-order-1 max-md:w-full max-md:rounded-xl max-md:border max-md:border-border max-md:bg-card max-md:p-3" data-testid="boe-totals">
          Assessable ₹{formatAmount(totals.assessable)} · Duty ₹{formatAmount(totals.duty)} · IGST ₹{formatAmount(totals.igst)}
          {totals.cess ? ` · Cess ₹${formatAmount(totals.cess)}` : ''} · <span className="font-semibold">Paid to customs ₹{formatAmount(totals.total)}</span>
        </p>
      </div>
      <p className="text-xs text-muted-foreground">IGST is worked out on the assessable value plus the duty; type the bill of entry&apos;s own figure if customs rounded it differently (within a rupee).</p>
      <div className="space-y-1">
        <Label htmlFor="boe-remarks">Remarks</Label>
        <Input id="boe-remarks" value={head.remarks} onChange={(e) => setHead((h) => ({ ...h, remarks: e.target.value }))} />
      </div>
      <div className="m-sticky-actions flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={Boolean(problem) || create.isPending}>
          {create.isPending ? 'Recording…' : 'Record and post'}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {problem ? <p className="text-sm text-muted-foreground">{problem}</p> : null}
      </div>
    </section>
  );
}

function BillOfEntrySheet({ id, canAct, onClose }: { id: string | null; canAct: boolean; onClose: () => void }) {
  const { data: boe, isLoading, error } = useBillOfEntry(id);
  const voidIt = useVoidBillOfEntry();
  const [reason, setReason] = useState('');
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => (open ? null : onClose())}>
      <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{boe ? `Bill of entry ${boe.number}` : 'Bill of entry'}</SheetTitle>
          <SheetDescription>{boe ? `${formatDate(boe.date)} · port ${boe.portCode} · ${boe.gstin}` : null}</SheetDescription>
        </SheetHeader>
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(error, 'Could not open the bill of entry')}</p> : null}
        {boe ? (
          <div className="space-y-4 text-sm" data-testid="boe-detail">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={boe.status === 'VOID' ? 'destructive' : 'outline'}>{boe.status === 'VOID' ? 'void' : 'posted'}</Badge>
              {boe.supplier ? <span>{boe.supplier.supplierName}</span> : null}
              {boe.supplierBill ? (
                <Link to={`/supplier-bills/${boe.supplierBill.id}`} className="text-primary hover:underline">
                  Bill {boe.supplierBill.billNumber}
                </Link>
              ) : null}
              {boe.sezGstin ? <span className="text-muted-foreground">from SEZ unit {boe.sezGstin}</span> : null}
            </div>
            {boe.status === 'VOID' && boe.voidReason ? <p className="rounded-md bg-destructive/10 p-2 text-destructive">Voided: {boe.voidReason}</p> : null}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2 font-medium">Item</th>
                    <th className="px-2 py-2 text-right font-medium">Assessable</th>
                    <th className="px-2 py-2 text-right font-medium">Duty</th>
                    <th className="px-2 py-2 text-right font-medium">IGST</th>
                    <th className="px-2 py-2 text-right font-medium">Cess</th>
                  </tr>
                </thead>
                <tbody>
                  {boe.lines.map((l) => (
                    <tr key={l.id} className="border-b border-border/60 last:border-0">
                      <td className="px-2 py-1.5">
                        {l.description}
                        <span className="block text-xs text-muted-foreground">
                          {[l.hsnCode ? `HSN ${l.hsnCode}` : null, `${Number(l.gstRate)}%`, l.itcEligible ? null : 'credit blocked'].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(l.assessableValue)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(l.customsDuty)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(l.igst)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(l.cess, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">Duty</dt><dd className="tabular-nums">₹{formatAmount(boe.customsDuty)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">IGST</dt><dd className="tabular-nums">₹{formatAmount(boe.igst)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Cess</dt><dd className="tabular-nums">₹{formatAmount(boe.cess)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Paid to customs</dt><dd className="font-semibold tabular-nums">₹{formatAmount(boe.totalAmount)}</dd></div>
            </dl>
            {boe.dutyAccount || boe.payableAccount ? (
              <p className="text-muted-foreground">
                Duty charged to {boe.dutyAccount ? `${boe.dutyAccount.code} ${boe.dutyAccount.name}` : '—'}; customs {boe.payableAccount ? `${boe.payableAccount.code} ${boe.payableAccount.name}` : '—'}.
                {boe.vouchers.length ? ` Vouchers: ${boe.vouchers.map((v) => `${v.sourceEvent.startsWith('REVERSE') ? 'reversed' : 'posted'} ${formatDate(v.postingDate)}`).join(', ')}.` : ''}
              </p>
            ) : (
              <p className="text-muted-foreground">Recorded without the books: no voucher.</p>
            )}
            {canAct && boe.status === 'POSTED' ? (
              <div className="space-y-2 rounded-md border border-border p-3">
                <Label htmlFor="boe-void-reason">Void it</Label>
                <p className="text-xs text-muted-foreground">Its voucher is reversed today and its credit leaves GSTR-3B.</p>
                <div className="flex gap-2">
                  <Input id="boe-void-reason" placeholder="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button
                    variant="destructive"
                    disabled={!reason.trim() || voidIt.isPending}
                    onClick={() =>
                      voidIt.mutate(
                        { id: boe.id, reason: reason.trim() },
                        { onSuccess: () => { toast.success(`Bill of entry ${boe.number} voided`); setReason(''); }, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not void it')) },
                      )
                    }
                  >
                    Void
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function BillsOfEntryTable({ rows, onOpen }: { rows: BillOfEntry[]; onOpen: (id: string) => void }) {
  if (!rows.length) return <EmptyState compact title="No bills of entry yet." />;
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full min-w-[44rem] text-sm" data-testid="boe-list">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Bill of entry</th>
            <th data-mobile-cell="wide" className="px-3 py-2 font-medium">Supplier</th>
            <th className="px-3 py-2 text-right font-medium">Assessable</th>
            <th className="px-3 py-2 text-right font-medium">Duty</th>
            <th className="px-3 py-2 text-right font-medium">IGST + cess</th>
            <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Paid to customs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => onOpen(r.id))}>
              <td className="px-3 py-2">
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => onOpen(r.id)}>
                  {r.number}
                </button>
                <span className="block text-xs text-muted-foreground">
                  {formatDate(r.date)} · {r.portCode}
                  {r.status === 'VOID' ? ' · void' : ''}
                </span>
              </td>
              <td className="px-3 py-2">
                {r.supplier?.supplierName ?? '—'}
                {r.supplierBill ? <span className="block text-xs text-muted-foreground">Bill {r.supplierBill.billNumber}</span> : null}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(r.assessableValue)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(r.customsDuty)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(Number(r.igst) + Number(r.cess))}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(r.totalAmount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BillsOfEntryPage() {
  const user = useAuthStore((s) => s.user);
  const canAct = hasPermission(user, 'compliance:write');
  const [params, setParams] = useSearchParams();
  const billId = params.get('bill');
  const recordId = params.get('record');
  const [creating, setCreating] = useState(Boolean(billId));
  const list = useBillsOfEntry();
  const close = () => {
    setCreating(false);
    setParams({}, { replace: true });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bills of entry"
        description="Imported goods: the customs duty, IGST and cess paid at customs. The IGST and cess are your input tax credit (GSTR-3B 4(A)(1)); the duty is a cost."
      >
        {canAct && !creating ? <Button onClick={() => setCreating(true)}>Record a bill of entry</Button> : null}
      </PageHeader>
      {canAct && creating ? <BillOfEntryForm billId={billId} onCancel={close} onDone={(id) => { setCreating(false); setParams({ record: id }, { replace: true }); }} /> : null}
      {list.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : list.error ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load bills of entry')}</p> : <BillsOfEntryTable rows={list.data ?? []} onOpen={(id) => setParams({ record: id })} />}
      <BillOfEntrySheet id={recordId} canAct={canAct} onClose={() => setParams({}, { replace: true })} />
    </div>
  );
}

export default BillsOfEntryPage;
