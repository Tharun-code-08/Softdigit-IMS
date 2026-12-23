import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { BillCurrencyFields } from '@/components/fx/ForeignCurrencyFields';
import { ImportBillFields } from './ImportBillFields';
import { DocumentReferenceSelect } from '@/components/shared';
import { DocumentDimensionFields } from '@/components/accounting/DocumentDimensionFields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { chosenDimensions } from '@/hooks/accounting/use-dimensions';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useGoodsReceipt, useGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useCreateSupplierBillFromGr, useReceiptBillPreview, type ReceiptBillLinePayload, type ReceiptBillPreview } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatGrOption } from '@/lib/document-display';
import { VALID_GST_SLABS } from '@/lib/sales-order-gst';
import { ChoiceSelect } from '@/components/shared/choice-select';

const money = (n: unknown) => Number(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the user changed on one receipt line: the supplier's price, a GST rate ('' = the line's own), blocked credit. */
type Choice = { price: string; rate: string; blocked: boolean };
const noChoice: Choice = { price: '', rate: '', blocked: false };

type PreviewLine = ReceiptBillPreview['lines'][number];

/** How a line's GST rate was chosen, when the user left it on Auto. */
function rateNote(line: PreviewLine | undefined, preview: ReceiptBillPreview | undefined): string {
  if (!line || !preview) return '';
  if (line.rateSource === 'NONE' && !preview.supplier.registered && !preview.reverseCharge) return 'none: no GSTIN';
  const rate = `${Number(line.gstRate)}%`;
  if (line.rateSource === 'HSN') return `${rate} (HSN ${line.hsnCode ?? ''})`.replace(' )', ')');
  if (line.rateSource === 'PRODUCT') return `${rate} (product)`;
  return rate;
}

/**
 * A bill from a posted goods receipt. The server works out each line's GST and the totals as the user
 * goes: the receipt's prices or the supplier's, the GST the supplier charged (Auto takes the product's
 * HSN code rate, else its own rate, when the supplier has a GSTIN), blocked credit, and reverse charge.
 */
export function ReceiptBillForm({ shopId, onCreated, initialGrId = '' }: { shopId?: string; onCreated?: () => void; /** Apps plan S14: the receipt "Create bill" came from. */ initialGrId?: string }) {
  const { data: grData } = useGoodsReceipts({ status: 'POSTED', shopId, limit: 100 });
  const postedGrs = grData?.items ?? [];
  const create = useCreateSupplierBillFromGr();
  const [grId, setGrId] = useState(initialGrId);
  const [head, setHead] = useState({ dueDate: '', remarks: '', supplierInvoiceNumber: '', supplierInvoiceDate: '' });
  const [reverseCharge, setReverseCharge] = useState(false);
  /** Whether the bill is an import, when chosen on the form; until then the server decides by currency and supplier. */
  const [importChoice, setImportChoice] = useState<boolean | null>(null);
  /** A foreign currency ('' is the base currency) and its rate ('' is the company rate on the bill date). */
  const [fx, setFx] = useState({ currency: '', rate: '' });
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  /** Accounting dimensions (10.1b): on the bill's price variance, its only expense (the stock is the receipt's). */
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const { data: gr } = useGoodsReceipt(grId);
  const grLines = gr?.items ?? [];
  const choose = (id: string, patch: Partial<Choice>) => setChoices((cur) => ({ ...cur, [id]: { ...(cur[id] ?? noChoice), ...patch } }));

  // Only what differs from the receipt goes to the server; in a foreign currency every price typed (the receipt's is
  // in the base currency).
  const lines: ReceiptBillLinePayload[] = grLines.flatMap((item) => {
    const c = choices[item.id] ?? noChoice;
    const price = c.price !== '' && (fx.currency || Number(c.price) !== Number(item.purchaseRate)) ? Number(c.price) : undefined;
    const rate = c.rate !== '' ? Number(c.rate) : undefined;
    if (price === undefined && rate === undefined && !c.blocked) return [];
    return [{ grItemId: item.id, ...(price !== undefined ? { unitCost: price } : {}), ...(rate !== undefined ? { gstRate: rate } : {}), ...(c.blocked ? { itcEligible: false } : {}) }];
  });
  const currencyPart = fx.currency ? { currency: fx.currency, ...(Number(fx.rate) > 0 ? { exchangeRate: Number(fx.rate) } : {}) } : {};
  // Debounced as text, so typing a price asks the server once it settles.
  const importPart = importChoice !== null ? { isImport: importChoice } : {};
  const payloadText = JSON.stringify({ ...(reverseCharge ? { reverseCharge: true } : {}), ...importPart, ...currencyPart, ...(lines.length ? { lines } : {}) });
  const settledText = useDebouncedValue(payloadText, 300);
  const settled = useMemo(() => JSON.parse(settledText) as { reverseCharge?: boolean; isImport?: boolean; currency?: string; exchangeRate?: number; lines?: ReceiptBillLinePayload[] }, [settledText]);
  const preview = useReceiptBillPreview(grId, settled);
  const bill = preview.data?.goodsReceiptId === grId ? preview.data : undefined;
  const lineOf = new Map((bill?.lines ?? []).map((l) => [l.grItemId, l]));
  const stale = payloadText !== settledText || preview.isFetching;
  const previewError = preview.error ? getApiErrorMessage(preview.error, 'Could not work out this bill') : null;

  const reset = () => {
    setGrId('');
    setHead({ dueDate: '', remarks: '', supplierInvoiceNumber: '', supplierInvoiceDate: '' });
    setReverseCharge(false);
    setImportChoice(null);
    setFx({ currency: '', rate: '' });
    setChoices({});
    setDimensions({});
  };

  const onCreate = async () => {
    if (!grId) {
      toast.error('Select a posted goods receipt');
      return;
    }
    try {
      await create.mutateAsync({
        grId,
        dueDate: head.dueDate || undefined,
        remarks: head.remarks || undefined,
        dimensions: chosenDimensions(dimensions),
        supplierInvoiceNumber: head.supplierInvoiceNumber.trim() || undefined,
        supplierInvoiceDate: head.supplierInvoiceDate || undefined,
        ...(reverseCharge ? { reverseCharge: true } : {}),
        ...importPart,
        ...currencyPart,
        lines: lines.length ? lines : undefined,
      });
      toast.success('Supplier bill created');
      reset();
      onCreated?.();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to create supplier bill'));
    }
  };

  const totals = bill?.totals;
  const taxParts = totals
    ? [
        ['CGST', totals.totalCgst],
        ['SGST', totals.totalSgst],
        ['IGST', totals.totalIgst],
        ['Cess', totals.totalCess],
      ].filter(([, v]) => Number(v) > 0)
    : [];
  const variance = Number(bill?.varianceAmount ?? 0);
  // A foreign-currency bill's lines and totals are in its currency; the receipt and the variance in the base currency.
  const billCurrency = bill?.currency ?? null;
  const inBill = (v: string | number) => (billCurrency ? `${billCurrency} ${money(v)}` : money(v));

  return (
    <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 max-md:[&>*]:min-w-0 md:grid-cols-2" data-testid="receipt-bill-form">
      <div className="space-y-2 max-md:col-span-2 md:col-span-2">
        <Label htmlFor="receipt-bill-gr">Posted GR</Label>
        <DocumentReferenceSelect
          id="receipt-bill-gr"
          items={postedGrs}
          value={grId}
          onValueChange={(next) => {
            setGrId(next);
            setChoices({});
          }}
          getValue={(item) => item.id}
          getLabel={(item) => formatGrOption(item)}
          placeholder="Select goods receipt"
        />
      </div>

      {grId ? (
        <div className="space-y-3 max-md:col-span-2 md:col-span-2">
          {bill ? (
            <p className="text-sm text-muted-foreground" data-testid="receipt-bill-supplier">
              Supplier: <span className="font-medium text-foreground">{bill.supplier.supplierName}</span>
              {bill.supplier.registered
                ? ` · GSTIN ${bill.supplier.taxId} · ${bill.supplyType === 'INTER_STATE' ? 'out-of-state: IGST' : 'in-state: CGST + SGST'}`
                : ' · no GSTIN, so its lines carry no GST unless you give a rate or choose reverse charge'}
            </p>
          ) : null}
          <BillCurrencyFields
            currency={fx.currency}
            rate={fx.rate}
            onChange={(next) => {
              // Prices typed in one currency mean nothing in another.
              if (next.currency !== fx.currency) setChoices((cur) => Object.fromEntries(Object.entries(cur).map(([id, c]) => [id, { ...c, price: '' }])));
              setFx({ currency: next.currency, rate: next.rate });
            }}
          />
          {fx.currency ? (
            <p className="text-xs text-muted-foreground" data-testid="receipt-bill-import">
              A bill in {fx.currency}: the supplier&apos;s prices are in {fx.currency} (left blank, the receipt&apos;s price converted), and no TDS is deducted.
            </p>
          ) : null}
          <ImportBillFields isImport={importChoice ?? bill?.isImport ?? Boolean(fx.currency)} reverseCharge={reverseCharge} onChange={setImportChoice} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={reverseCharge} onChange={(e) => setReverseCharge(e.target.checked)} />
            <span>
              Reverse charge <span className="text-muted-foreground">(you pay the GST to the government; the supplier is owed the value before GST)</span>
            </span>
          </label>

          {grLines.length ? (
            <div className="relative overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[48rem] text-sm" data-testid="gr-bill-prices">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2 font-medium">Product</th>
                    <th className="px-2 py-2 text-right font-medium">Qty</th>
                    <th className="px-2 py-2 text-right font-medium">Receipt price</th>
                    <th className="w-32 px-2 py-2 text-right font-medium">Supplier&apos;s price{fx.currency ? ` (${fx.currency})` : ''}</th>
                    <th className="w-36 px-2 py-2 font-medium">GST</th>
                    <th className="px-2 py-2 text-right font-medium" data-mobile-cell="amount">Before GST</th>
                    <th className="px-2 py-2 text-right font-medium">GST amount</th>
                    <th className="px-2 py-2 text-center font-medium">Claim input tax</th>
                  </tr>
                </thead>
                <tbody>
                  {grLines.map((item) => {
                    const c = choices[item.id] ?? noChoice;
                    const line = lineOf.get(item.id);
                    const name = item.product?.description ?? item.productId;
                    const gstAmount = line ? Number(line.cgstAmount) + Number(line.sgstAmount) + Number(line.igstAmount) + Number(line.cessAmount) : null;
                    return (
                      <tr key={item.id} className="border-b border-border/60 align-top last:border-0">
                        <td className="px-2 py-1.5">{name}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{Number(item.quantity)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{Number(item.purchaseRate).toFixed(2)}</td>
                        <td className="px-2 py-1">
                          <Input
                            aria-label={`Supplier price for ${name}`}
                            inputMode="decimal"
                            className="h-8 text-right"
                            placeholder={fx.currency && line ? Number(line.unitCost).toFixed(2) : Number(item.purchaseRate).toFixed(2)}
                            value={c.price}
                            onChange={(e) => choose(item.id, { price: e.target.value.replace(/[^0-9.]/g, '') })}
                          />
                        </td>
                        <td className="px-2 py-1">
                          <ChoiceSelect
                            aria-label={`GST rate for ${name}`}
                            className="h-8 min-w-24"
                            value={c.rate}
                            onValueChange={(rate) => choose(item.id, { rate })}
                            emptyLabel="Auto"
                            options={VALID_GST_SLABS.map((r) => ({ value: String(r), label: `${r}%` }))}
                          />
                          {c.rate === '' ? <p className="mt-0.5 text-xs text-muted-foreground">{rateNote(line, bill)}</p> : null}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{line ? money(line.taxableValue) : '—'}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{gstAmount === null ? '—' : money(gstAmount)}</td>
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Claim input tax on ${name}`}
                            className="h-4 w-4"
                            checked={!c.blocked}
                            onChange={(e) => choose(item.id, { blocked: !e.target.checked })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {previewError ? (
            <p className="text-sm text-destructive" role="alert">
              {previewError}
            </p>
          ) : null}
          {bill && totals ? (
            <div className="space-y-1 text-sm">
              <p className="tabular-nums" data-testid="gr-bill-totals">
                Before GST {inBill(totals.taxableValue)}
                {taxParts.map(([label, v]) => ` · ${label} ${money(v)}`).join('')}
                {bill.reverseCharge
                  ? ` · Payable to the supplier ${inBill(totals.totalValue)} · GST you pay under reverse charge ${money(bill.reverseChargeTax)}`
                  : ` · Total ${inBill(totals.totalValue)}`}
              </p>
              {bill.tds ? (
                <p data-testid="gr-bill-tds">
                  {Number(bill.tds.amount) > 0
                    ? `TDS ${bill.tds.sectionCode} ${money(bill.tds.amount)} (${bill.tds.note}) · Payable to the supplier ${money(bill.payable)}`
                    : `No TDS yet: ${bill.tds.note}`}
                </p>
              ) : null}
              {Number(bill.blockedTax) > 0 ? (
                <p className="text-muted-foreground">Input tax not claimed: {money(bill.blockedTax)}, charged to purchase price variance.</p>
              ) : null}
              {variance !== 0 ? (
                <p data-testid="gr-bill-variance">
                  {billCurrency
                    ? `Before GST, the bill is ${inBill(totals.taxableValue)} (${money(bill.taxableInBase ?? 0)} ${bill.baseCurrency ?? ''} at ${Number(bill.exchangeRate)}) against the receipt's ${money(bill.receiptValue)}: a difference of ${money(variance)}, posted to purchase price variance.`
                    : `Before GST, the bill is ${money(totals.taxableValue)} against the receipt's ${money(bill.receiptValue)}: a difference of ${money(variance)}, posted to purchase price variance.`}
                </p>
              ) : null}
              {bill.overBilling ? (
                <p className="text-destructive" role="alert">
                  {bill.overBilling.message}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2 max-md:col-span-2">
        <Label htmlFor="gr-bill-invoice">Supplier&apos;s invoice no.</Label>
        <Input id="gr-bill-invoice" maxLength={60} value={head.supplierInvoiceNumber} onChange={(e) => setHead((p) => ({ ...p, supplierInvoiceNumber: e.target.value }))} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="gr-bill-invoice-date">Supplier&apos;s invoice date</Label>
        <Input id="gr-bill-invoice-date" type="date" value={head.supplierInvoiceDate} onChange={(e) => setHead((p) => ({ ...p, supplierInvoiceDate: e.target.value }))} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="gr-bill-due">Due date</Label>
        <Input id="gr-bill-due" type="date" value={head.dueDate} onChange={(e) => setHead((p) => ({ ...p, dueDate: e.target.value }))} />
      </div>
      <div className="space-y-2 max-md:col-span-2">
        <Label htmlFor="gr-bill-remarks">Remarks</Label>
        <Input id="gr-bill-remarks" value={head.remarks} onChange={(e) => setHead((p) => ({ ...p, remarks: e.target.value }))} />
      </div>
      <DocumentDimensionFields idPrefix="gr-bill" className="max-md:col-span-2 md:col-span-2" value={dimensions} onChange={setDimensions} />
      <div className="max-md:col-span-2 max-md:[&>button]:w-full md:col-span-2">
        <Button onClick={onCreate} disabled={!grId || create.isPending || stale || Boolean(previewError) || Boolean(bill?.overBilling)}>
          {create.isPending ? 'Creating…' : 'Create bill'}
        </Button>
      </div>
    </div>
  );
}
