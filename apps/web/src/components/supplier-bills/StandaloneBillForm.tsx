import { useState } from 'react';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { toast } from 'sonner';
import { BillCurrencyFields } from '@/components/fx/ForeignCurrencyFields';
import { DocumentDimensionFields } from '@/components/accounting/DocumentDimensionFields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { chosenDimensions } from '@/hooks/accounting/use-dimensions';
import { useShops } from '@/hooks/use-shops';
import { estimateBillTotals, useBillAccounts, useCreateStandaloneSupplierBill } from '@/hooks/use-supplier-bills';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { billIsImport } from '@/lib/imports';
import { ImportBillFields } from './ImportBillFields';
import { VALID_GST_SLABS } from '@/lib/sales-order-gst';
import { ChoiceSelect } from '@/components/shared/choice-select';

/**
 * itc: the line's input tax can be claimed (unticked for blocked credit, which is charged to its account).
 * serviceStart/serviceEnd: a service over a period, its cost deferred and recognized monthly (accounting 6.4b).
 */
type Line = {
  description: string;
  accountId: string;
  quantity: string;
  unitCost: string;
  gstRate: string;
  hsnCode: string;
  itc: boolean;
  serviceStart: string;
  serviceEnd: string;
  /** Accounting dimensions of this line, over the bill's (10.1b). */
  dimensions: Record<string, string>;
};
const blank = (): Line => ({ description: '', accountId: '', quantity: '1', unitCost: '', gstRate: '18', hsnCode: '', itc: true, serviceStart: '', serviceEnd: '', dimensions: {} });
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A bill without a goods receipt: services, expenses or assets, each line charged to an account, with GST. */
export function StandaloneBillForm({ defaultShopId, onCreated }: { defaultShopId?: string; onCreated?: () => void }) {
  const { data: suppliers = [] } = useSuppliers(undefined, undefined, { fetchAll: true });
  const { data: shops = [] } = useShops();
  const { data: accounts = [] } = useBillAccounts();
  const create = useCreateStandaloneSupplierBill();
  const [head, setHead] = useState({ supplierId: '', shopId: defaultShopId ?? '', billDate: '', supplierInvoiceNumber: '', supplierInvoiceDate: '', dueDate: '', remarks: '' });
  const [reverseCharge, setReverseCharge] = useState(false);
  /** Whether the bill is an import, when chosen on the form; until then it follows the currency and the supplier. */
  const [importChoice, setImportChoice] = useState<boolean | null>(null);
  /** A foreign currency ('' is the base currency) and its rate ('' is the company rate on the bill date). */
  const [fx, setFx] = useState({ currency: '', rate: '' });
  const [lines, setLines] = useState<Line[]>([blank()]);
  /** Accounting dimensions of the whole bill (10.1b): on each expense line unless the line names its own. */
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const needsAccounts = accounts.length > 0;
  // MRP pricing (the company's basis, as the server bills it): costs include GST.
  const pricesIncludeTax = usePricesIncludeTax();
  const isImport = billIsImport(importChoice, Boolean(fx.currency), suppliers.find((s) => s.id === head.supplierId));
  // Goods from abroad carry no GST: the IGST is paid at customs, on the bill of entry.
  const importOfGoods = isImport && !reverseCharge;
  const set = (i: number, patch: Partial<Line>) => setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  // A line on "Auto" is estimated without GST; the server takes the rate (and cess) from the HSN code when the
  // supplier has a GSTIN or the bill is reverse charge.
  const totals = estimateBillTotals(
    lines.map((l) => ({ quantity: Number(l.quantity), unitCost: Number(l.unitCost), gstRate: importOfGoods ? 0 : Number(l.gstRate || 0) })),
    { reverseCharge, imported: isImport, pricesIncludeTax },
  );
  const problem = !head.supplierId
    ? 'Choose the supplier'
    : lines.some((l) => !l.description.trim() || !(Number(l.quantity) > 0) || l.unitCost === '')
      ? 'Every line needs a description, a quantity and a price'
      : needsAccounts && lines.some((l) => !l.accountId)
        ? 'Choose the account each line is charged to'
        : lines.some((l) => Boolean(l.serviceStart) !== Boolean(l.serviceEnd))
          ? "Give each service period's start and end"
          : lines.some((l) => l.serviceStart && l.serviceEnd && l.serviceEnd < l.serviceStart)
            ? 'A service period ends before it starts'
            : null;
  // A service period defers the cost in the books (accounting 6.4b): on bills in the base currency, once accounts are in use.
  const servicePeriods = needsAccounts && !fx.currency;

  const save = () =>
    create.mutate(
      {
        supplierId: head.supplierId,
        shopId: head.shopId || undefined,
        billDate: head.billDate || undefined,
        supplierInvoiceNumber: head.supplierInvoiceNumber.trim() || undefined,
        supplierInvoiceDate: head.supplierInvoiceDate || undefined,
        dueDate: head.dueDate || undefined,
        remarks: head.remarks.trim() || undefined,
        dimensions: chosenDimensions(dimensions),
        ...(reverseCharge ? { reverseCharge: true } : {}),
        ...(importChoice !== null ? { isImport: importChoice } : {}),
        ...(fx.currency ? { currency: fx.currency, ...(Number(fx.rate) > 0 ? { exchangeRate: Number(fx.rate) } : {}) } : {}),
        items: lines.map((l) => ({
          description: l.description.trim(),
          accountId: l.accountId || undefined,
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
          ...(importOfGoods ? { gstRate: 0 } : l.gstRate !== '' ? { gstRate: Number(l.gstRate) } : {}),
          hsnCode: l.hsnCode.trim() || undefined,
          ...(l.itc ? {} : { itcEligible: false }),
          ...(servicePeriods && l.serviceStart && l.serviceEnd ? { serviceStartDate: l.serviceStart, serviceEndDate: l.serviceEnd } : {}),
          dimensions: chosenDimensions(l.dimensions),
        })),
      },
      {
        onSuccess: (bill) => {
          toast.success(`Supplier bill ${bill.billNumber} created`);
          setHead((h) => ({ ...h, supplierInvoiceNumber: '', supplierInvoiceDate: '', dueDate: '', remarks: '' }));
          setReverseCharge(false);
          setFx({ currency: '', rate: '' });
          setLines([blank()]);
          setDimensions({});
          onCreated?.();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Failed to create supplier bill')),
      },
    );

  return (
    <div className="space-y-4" data-testid="standalone-bill-form">
      <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 max-md:[&>*]:min-w-0 md:grid-cols-3">
        <div className="space-y-2 max-md:col-span-2">
          <Label htmlFor="sb-supplier">Supplier</Label>
          <ChoiceSelect
            id="sb-supplier"
            search="suppliers"
            value={head.supplierId}
            onValueChange={(supplierId) => setHead((h) => ({ ...h, supplierId }))}
            emptyLabel="Choose…"
            options={suppliers.map((s) => ({ value: s.id, label: s.supplierName }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sb-shop">Shop</Label>
          <ChoiceSelect
            id="sb-shop"
            value={head.shopId}
            onValueChange={(shopId) => setHead((h) => ({ ...h, shopId }))}
            emptyLabel="Your shop"
            options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sb-date">Bill date</Label>
          <Input id="sb-date" type="date" value={head.billDate} onChange={(e) => setHead((h) => ({ ...h, billDate: e.target.value }))} />
        </div>
        <div className="space-y-2 max-md:col-span-2">
          <Label htmlFor="sb-inv">Supplier&apos;s invoice no.</Label>
          <Input id="sb-inv" maxLength={60} value={head.supplierInvoiceNumber} onChange={(e) => setHead((h) => ({ ...h, supplierInvoiceNumber: e.target.value }))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sb-inv-date">Supplier&apos;s invoice date</Label>
          <Input id="sb-inv-date" type="date" value={head.supplierInvoiceDate} onChange={(e) => setHead((h) => ({ ...h, supplierInvoiceDate: e.target.value }))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sb-due">Due date</Label>
          <Input id="sb-due" type="date" value={head.dueDate} onChange={(e) => setHead((h) => ({ ...h, dueDate: e.target.value }))} />
        </div>
      </div>

      <BillCurrencyFields currency={fx.currency} rate={fx.rate} onChange={(next) => setFx({ currency: next.currency, rate: next.rate })} />
      {fx.currency ? (
        <p className="text-xs text-muted-foreground" data-testid="standalone-bill-import">
          A bill in {fx.currency}: the prices are in {fx.currency}, and no TDS is deducted.
        </p>
      ) : null}

      <ImportBillFields isImport={isImport} reverseCharge={reverseCharge} onChange={setImportChoice} />

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={reverseCharge} onChange={(e) => setReverseCharge(e.target.checked)} />
        <span>
          Reverse charge <span className="text-muted-foreground">(you pay the GST to the government; the supplier is owed the value before GST)</span>
        </span>
      </label>

      <DocumentDimensionFields idPrefix="sb" value={dimensions} onChange={setDimensions} />

      <div className="space-y-2">
        <Label>Lines</Label>
        <div className="relative overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-2 font-medium">Description</th>
                {needsAccounts ? <th className="px-2 py-2 font-medium">Charged to</th> : null}
                <th className="w-20 px-2 py-2 font-medium">Qty</th>
                <th className="w-28 px-2 py-2 font-medium">Price</th>
                <th className="w-24 px-2 py-2 font-medium">GST %</th>
                <th className="w-24 px-2 py-2 font-medium">HSN/SAC</th>
                <th className="w-20 px-2 py-2 text-center font-medium">Claim input tax</th>
                <th className="w-16 px-2 py-2" data-mobile-cell="actions" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-b border-border/60 last:border-0">
                  <td className="px-2 py-1">
                    <Input aria-label={`Line ${i + 1} description`} value={l.description} maxLength={300} onChange={(e) => set(i, { description: e.target.value })} />
                    {servicePeriods ? (
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground" title="A service over a period: its cost is deferred and recognized month by month into the line's account">
                        <span>Service</span>
                        <Input aria-label={`Line ${i + 1} service start`} type="date" className="h-8 w-36 text-xs" value={l.serviceStart} onChange={(e) => set(i, { serviceStart: e.target.value })} />
                        <span>to</span>
                        <Input aria-label={`Line ${i + 1} service end`} type="date" className="h-8 w-36 text-xs" value={l.serviceEnd} onChange={(e) => set(i, { serviceEnd: e.target.value })} />
                      </div>
                    ) : null}
                    {needsAccounts ? (
                      <DocumentDimensionFields
                        idPrefix={`sb-line-${i}`}
                        className="mt-1"
                        compact
                        labelPrefix={`Line ${i + 1}`}
                        emptyLabel={(d) => `${d.name}: ${dimensions[d.id] ? "the bill's" : 'none'}`}
                        value={l.dimensions}
                        onChange={(next) => set(i, { dimensions: next })}
                      />
                    ) : null}
                  </td>
                  {needsAccounts ? (
                    <td className="px-2 py-1">
                      <ChoiceSelect
                        aria-label={`Line ${i + 1} account`}
                        className="h-9 min-w-44"
                        search="accounts"
                        value={l.accountId}
                        onValueChange={(accountId) => set(i, { accountId })}
                        emptyLabel="Choose…"
                        options={accounts.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
                      />
                    </td>
                  ) : null}
                  <td className="px-2 py-1">
                    <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value.replace(/[^0-9.]/g, '') })} />
                  </td>
                  <td className="px-2 py-1">
                    <Input aria-label={`Line ${i + 1} price`} inputMode="decimal" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value.replace(/[^0-9.]/g, '') })} />
                  </td>
                  <td className="px-2 py-1">
                    <div
                      title={
                        importOfGoods
                          ? 'No GST on goods from abroad: the IGST is paid at customs, on the bill of entry'
                          : "Auto: the HSN code's rate when the supplier has a GSTIN or the bill is reverse charge; otherwise none"
                      }
                    >
                      <ChoiceSelect
                        aria-label={`Line ${i + 1} GST`}
                        className="h-9 min-w-24"
                        disabled={importOfGoods}
                        value={importOfGoods ? '0' : l.gstRate}
                        onValueChange={(gstRate) => set(i, { gstRate })}
                        emptyLabel="Auto"
                        options={VALID_GST_SLABS.map((r) => ({ value: String(r), label: `${r}%` }))}
                      />
                    </div>
                  </td>
                  <td className="px-2 py-1">
                    <Input aria-label={`Line ${i + 1} HSN`} maxLength={20} value={l.hsnCode} onChange={(e) => set(i, { hsnCode: e.target.value })} />
                  </td>
                  <td className="px-2 py-1 text-center">
                    <input type="checkbox" aria-label={`Line ${i + 1} claim input tax`} className="h-4 w-4" checked={l.itc} onChange={(e) => set(i, { itc: e.target.checked })} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    {lines.length > 1 ? (
                      <Button size="sm" variant="ghost" onClick={() => setLines((cur) => cur.filter((_, j) => j !== i))}>
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="outline" onClick={() => setLines((cur) => [...cur, blank()])}>
            Add line
          </Button>
          <p className="text-sm tabular-nums" data-testid="standalone-bill-totals">
            {fx.currency ? `${fx.currency} · ` : ''}
            {reverseCharge
              ? `Before GST ${money(totals.taxable)} · GST you pay under reverse charge ${money(totals.gst)} · Payable to the supplier (estimate) ${money(totals.payable)}`
              : `Before GST ${money(totals.taxable)} · GST ${money(totals.gst)} · Total (estimate) ${money(totals.total)}`}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="sb-remarks">Remarks</Label>
        <Input id="sb-remarks" value={head.remarks} onChange={(e) => setHead((h) => ({ ...h, remarks: e.target.value }))} />
      </div>
      <div className="flex flex-wrap items-center gap-3 max-md:gap-2 max-md:[&>button]:w-full">
        <Button onClick={save} disabled={Boolean(problem) || create.isPending}>
          {create.isPending ? 'Creating…' : 'Create bill'}
        </Button>
        {problem ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
    </div>
  );
}
