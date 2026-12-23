import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { COUNTRY_OPTIONS, INVOICE_TYPES, isExport, type GstInvoiceType } from '@/lib/gst-invoice-type';
import { ChoiceSelect } from '@/components/shared/choice-select';


export type GstTreatment = {
  invoiceType: GstInvoiceType;
  exportCountry: string;
  exportPortCode: string;
  shippingBillNumber: string;
  shippingBillDate: string;
};

export const regularTreatment = (): GstTreatment => ({ invoiceType: 'REGULAR', exportCountry: '', exportPortCode: '', shippingBillNumber: '', shippingBillDate: '' });

/** What an invoice sends for its GST treatment: nothing for a regular sale; an export's details when it is one. */
export function treatmentPayload(t: GstTreatment) {
  if (t.invoiceType === 'REGULAR') return {};
  if (!isExport(t.invoiceType)) return { invoiceType: t.invoiceType };
  return {
    invoiceType: t.invoiceType,
    exportCountry: t.exportCountry || undefined,
    exportPortCode: t.exportPortCode.trim() || undefined,
    shippingBillNumber: t.shippingBillNumber.trim() || undefined,
    shippingBillDate: t.shippingBillDate || undefined,
  };
}

/** What is missing before an invoice with this treatment can be sent, if anything. */
export function treatmentProblem(t: GstTreatment): string | null {
  if (isExport(t.invoiceType) && !t.exportCountry) return 'Choose the country the export goes to';
  if (Boolean(t.shippingBillNumber.trim()) !== Boolean(t.shippingBillDate)) return "Give the shipping bill's number and date together, or leave both for later";
  return null;
}

/**
 * An invoice's GST treatment (slice 9.3): a regular sale, an export or a supply to an SEZ (each with IGST, or under the
 * letter of undertaking without it), or a deemed export; and for an export, where it goes and, once customs give them,
 * its port and shipping bill (they can be added on the invoice later).
 */
export function GstTreatmentFields({ value, onChange }: { value: GstTreatment; onChange: (next: GstTreatment) => void }) {
  const chosen = INVOICE_TYPES.find((t) => t.value === value.invoiceType) ?? INVOICE_TYPES[0];
  const set = (patch: Partial<GstTreatment>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-3" data-testid="gst-treatment">
      <div className="w-[320px] max-w-full space-y-1 max-md:w-full">
        <Label htmlFor="invoice-gst-treatment">GST treatment</Label>
        <ChoiceSelect
          id="invoice-gst-treatment"
          value={value.invoiceType}
          onValueChange={(next) => set({ invoiceType: next as GstInvoiceType })}
          options={INVOICE_TYPES.map((t) => ({ value: t.value, label: t.label }))}
        />
        <p className="text-xs text-muted-foreground">{chosen.hint}</p>
      </div>
      {isExport(value.invoiceType) ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="invoice-export-country">Country of destination</Label>
            <ChoiceSelect
              id="invoice-export-country"
              search="countries"
              value={value.exportCountry}
              onValueChange={(exportCountry) => set({ exportCountry })}
              emptyLabel="Choose…"
              options={COUNTRY_OPTIONS.map((c) => ({ value: c.code, label: c.name }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="invoice-export-port">Port code</Label>
            <Input id="invoice-export-port" placeholder="e.g. INMAA1 (can follow)" maxLength={6} value={value.exportPortCode} onChange={(e) => set({ exportPortCode: e.target.value.toUpperCase() })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="invoice-shipping-bill">Shipping bill number</Label>
            <Input id="invoice-shipping-bill" inputMode="numeric" placeholder="Up to 7 digits (can follow)" maxLength={7} value={value.shippingBillNumber} onChange={(e) => set({ shippingBillNumber: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="invoice-shipping-bill-date">Shipping bill date</Label>
            <Input id="invoice-shipping-bill-date" type="date" value={value.shippingBillDate} onChange={(e) => set({ shippingBillDate: e.target.value })} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
