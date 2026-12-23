import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useCreateEwayBillFromInvoice, type EwayBill } from '@/hooks/use-eway-bills';
import { useInvoices } from '@/hooks/use-invoices';
import { getApiErrorMessage } from '@/lib/api-error';
import { isExport } from '@/lib/gst-invoice-type';
import { PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';
const caption = 'block text-sm font-medium leading-none text-foreground';

/**
 * A draft e-way bill made from an issued invoice: its lines, the customer's address, and the sender's GSTIN, address
 * and PIN code from the shop's GST registration, which generating on the GST portal needs (a hand-made draft has no
 * sender GSTIN). An export (slice 9.3b) goes to the port of export: billed to the buyer abroad, delivered to the port,
 * whose place, PIN code and state are asked for.
 */
export function EwayBillFromInvoice({ onCreated }: { onCreated: (bill: EwayBill) => void }) {
  const { data: invoices = [], isLoading } = useInvoices();
  const fromInvoice = useCreateEwayBillFromInvoice();
  const [invoiceId, setInvoiceId] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [distanceKm, setDistanceKm] = useState('');
  const [port, setPort] = useState({ address: '', place: '', pincode: '', stateCode: '' });
  const issued = invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'VOID');
  // A search box above the list narrows it by invoice number or customer; the chosen invoice stays in it (last).
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const q = invoiceSearch.trim().toLowerCase();
  const matching = q ? issued.filter((i) => i.invoiceNumber?.toLowerCase().includes(q) || i.customer?.customerName?.toLowerCase().includes(q)) : issued;
  const chosen = issued.find((i) => i.id === invoiceId);
  const shown = chosen && !matching.includes(chosen) ? [...matching, chosen] : matching;
  const exported = isExport(issued.find((i) => i.id === invoiceId)?.invoiceType);
  const portMissing = exported && (!port.place.trim() || !/^[1-9]\d{5}$/.test(port.pincode) || !port.stateCode);

  const onCreate = () =>
    fromInvoice.mutate(
      {
        invoiceId,
        transportMode: 'ROAD',
        vehicleNumber: vehicleNumber.trim().toUpperCase() || undefined,
        distanceKm: distanceKm ? Number(distanceKm) : undefined,
        ...(exported ? { portAddress: port.address.trim() || undefined, portPlace: port.place.trim(), portPincode: port.pincode, portStateCode: port.stateCode } : {}),
      },
      {
        onSuccess: (bill) => {
          toast.success(`Draft e-way bill made from ${bill.documentNumber}`);
          onCreated(bill);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not make the e-way bill from the invoice')),
      },
    );

  return (
    <Card data-testid="eway-from-invoice">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">From an invoice</CardTitle>
        <p className="text-sm text-muted-foreground">Takes the invoice’s lines, the customer’s address and your GSTIN and address, ready to generate on the GST portal. Or fill in the form below by hand.</p>
      </CardHeader>
      <CardContent className="m-fields flex flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1 space-y-2 text-sm">
          <span className={caption}>Invoice</span>
          {issued.length > 0 ? (
            <Input
              aria-label="Search invoices"
              type="search"
              className="h-8 text-xs"
              placeholder="Search by invoice no. or customer..."
              value={invoiceSearch}
              onChange={(e) => setInvoiceSearch(e.target.value)}
            />
          ) : null}
          <select aria-label="Invoice for the e-way bill" className={selectClass} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={isLoading}>
            <option value="">{isLoading ? 'Loading…' : 'Choose…'}</option>
            {shown.map((i) => (
              <option key={i.id} value={i.id}>
                {i.invoiceNumber}
                {i.customer ? ` · ${i.customer.customerName}` : ''}
              </option>
            ))}
            {issued.length > 0 && shown.length === 0 ? (
              <option value="__no-match" disabled>
                No invoices found
              </option>
            ) : null}
          </select>
        </label>
        <label className="m-half space-y-2 text-sm">
          <span className={caption}>Vehicle no.</span>
          <Input aria-label="Vehicle number for the invoice's e-way bill" className="w-36" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="KA01AB1234" />
        </label>
        <label className="space-y-2 text-sm">
          <span className={caption}>Distance (km)</span>
          <Input aria-label="Distance for the invoice's e-way bill" className="w-28" type="number" min={0} value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
        </label>
        <Button variant="outline" onClick={onCreate} disabled={!invoiceId || portMissing || fromInvoice.isPending}>
          Make the draft
        </Button>
        {exported ? (
          <div className="m-fields flex w-full flex-wrap items-end gap-3 rounded-md border border-border p-3" data-testid="eway-export-port">
            <p className="w-full text-xs text-muted-foreground">An export: the e-way bill takes the goods to the port of export, billed to the buyer abroad. Give the port, and the distance to it.</p>
            <label className="min-w-56 flex-1 space-y-1 text-sm">
              <span className={caption}>Port (name or address)</span>
              <Input aria-label="Port address" value={port.address} onChange={(e) => setPort((p) => ({ ...p, address: e.target.value }))} placeholder="Chennai Port, Rajaji Salai" />
            </label>
            <label className="m-half space-y-1 text-sm">
              <span className={caption}>Place</span>
              <Input aria-label="Port place" className="w-36" value={port.place} onChange={(e) => setPort((p) => ({ ...p, place: e.target.value }))} placeholder="Chennai" />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>PIN code</span>
              <Input aria-label="Port PIN code" className="w-28" inputMode="numeric" maxLength={6} value={port.pincode} onChange={(e) => setPort((p) => ({ ...p, pincode: e.target.value.replace(/\D/g, '') }))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>State</span>
              <select aria-label="Port state" className={selectClass} value={port.stateCode} onChange={(e) => setPort((p) => ({ ...p, stateCode: e.target.value }))}>
                <option value="">Choose…</option>
                {PLACE_OF_SUPPLY_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
