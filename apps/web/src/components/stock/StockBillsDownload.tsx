import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FileDown, Loader2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiData } from '@/lib/api-data';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';

type Kind = 'sold' | 'all';

type SoldItemRow = {
  invoice_number: string;
  invoice_date: string;
  customer: string;
  status: string;
  product_code: string;
  item: string;
  quantity: number;
  uom: string;
  unit_price: number;
  discount: number;
  taxable_value: number;
  tax: number;
  line_total: number;
};

type LedgerRow = {
  transaction_date: string;
  transaction_type: string;
  reference_number: string | null;
  product_code: string;
  description: string;
  in_qty: number | string;
  out_qty: number | string;
  balance_qty: number | string;
};

const SOLD_COLUMNS: CsvColumn<SoldItemRow>[] = [
  { header: 'Invoice date', value: (r) => String(r.invoice_date).slice(0, 10) },
  { header: 'Invoice no.', value: (r) => r.invoice_number },
  { header: 'Customer', value: (r) => r.customer },
  { header: 'SKU', value: (r) => r.product_code },
  { header: 'Item', value: (r) => r.item },
  { header: 'Quantity', value: (r) => r.quantity },
  { header: 'UOM', value: (r) => r.uom },
  { header: 'Rate', value: (r) => r.unit_price },
  { header: 'Discount', value: (r) => r.discount },
  { header: 'Taxable value', value: (r) => r.taxable_value },
  { header: 'Tax', value: (r) => r.tax },
  { header: 'Line total', value: (r) => r.line_total },
  { header: 'Invoice status', value: (r) => r.status },
];

const LEDGER_COLUMNS: CsvColumn<LedgerRow>[] = [
  { header: 'Date', value: (r) => String(r.transaction_date).slice(0, 10) },
  { header: 'Movement', value: (r) => r.transaction_type },
  { header: 'Reference', value: (r) => r.reference_number ?? '' },
  { header: 'SKU', value: (r) => r.product_code },
  { header: 'Item', value: (r) => r.description },
  { header: 'In', value: (r) => Number(r.in_qty) },
  { header: 'Out', value: (r) => Number(r.out_qty) },
  { header: 'Balance', value: (r) => Number(r.balance_qty) },
];

/** yyyy-mm-dd for a date input, in local time. */
function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function firstOfMonth() {
  const now = new Date();
  return isoDay(new Date(now.getFullYear(), now.getMonth(), 1));
}

/**
 * Downloads a CSV for a chosen date range from the Stock page: the items sold on sales invoices
 * (one row per invoice line), or every stock movement of all items (received, sold, issued,
 * moved, adjusted) from the stock ledger. Follows the plant filter on the page.
 */
export function StockBillsDownload({ shopId }: { shopId?: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('sold');
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [busy, setBusy] = useState(false);
  const rangeProblem = !from || !to ? 'Pick both dates.' : from > to ? 'The start date is after the end date.' : null;

  async function download() {
    if (rangeProblem || !checkExportAllowed()) return;
    setBusy(true);
    try {
      // Whole days in local time: from the start of the first day to the end of the last.
      const params = {
        date_from: new Date(`${from}T00:00:00`).toISOString(),
        date_to: new Date(`${to}T23:59:59.999`).toISOString(),
        ...(shopId ? { shop_id: shopId } : {}),
      };
      const res = await api.get(kind === 'sold' ? '/reports/sold-items' : '/reports/stock-ledger', { params });
      const payload = apiData(res);
      const rows = (Array.isArray(payload) ? payload : (payload?.data ?? [])) as unknown[];
      if (rows.length === 0) {
        toast.info(kind === 'sold' ? 'No items were sold in that period.' : 'No stock moved in that period.');
        return;
      }
      const csv = kind === 'sold'
        ? toCsv(rows as SoldItemRow[], SOLD_COLUMNS)
        : toCsv(rows as LedgerRow[], LEDGER_COLUMNS);
      downloadCsv(`${kind === 'sold' ? 'sold-items' : 'all-items'}-${from}-to-${to}.csv`, csv);
      toast.success(`Downloaded ${rows.length} row(s)`);
      setOpen(false);
    } catch {
      toast.error('Could not download. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileDown className="mr-2 h-4 w-4" /> Download bills
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Download bills</DialogTitle>
            <DialogDescription>Pick what to download and the dates it covers. It downloads as a CSV file.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">What to download</legend>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input type="radio" name="bills-kind" className="mt-1" checked={kind === 'sold'} onChange={() => setKind('sold')} />
                <span>
                  <span className="font-medium">Sold items</span>
                  <span className="block text-xs text-muted-foreground">Every item on your sales invoices, with invoice, customer, quantity, rate, tax and total.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input type="radio" name="bills-kind" className="mt-1" checked={kind === 'all'} onChange={() => setKind('all')} />
                <span>
                  <span className="font-medium">All items</span>
                  <span className="block text-xs text-muted-foreground">Every stock movement of all items: received, sold, issued, moved and adjusted.</span>
                </span>
              </label>
            </fieldset>
            <div className="flex flex-wrap gap-3">
              <div className="space-y-1">
                <Label htmlFor="bills-from">From</Label>
                <Input id="bills-from" type="date" className="w-[170px]" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bills-to">To</Label>
                <Input id="bills-to" type="date" className="w-[170px]" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </div>
            </div>
            {rangeProblem && <p className="text-xs text-destructive">{rangeProblem}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={download} disabled={busy || !!rangeProblem}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
              Download CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
