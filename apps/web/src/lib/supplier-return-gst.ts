type Money = string | number | null | undefined;

const inr = (value: Money) => {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
};

/**
 * How a return to the supplier's total is made up, when it carries GST: "Before GST ₹126.00 · CGST ₹3.15 · SGST
 * ₹3.15". Under reverse charge the GST is not the supplier's to refund (we reverse it ourselves).
 */
export function supplierReturnGstNote(ret: {
  taxableValue?: Money;
  totalCgst?: Money;
  totalSgst?: Money;
  totalIgst?: Money;
  totalCess?: Money;
  reverseCharge?: boolean;
}): string | null {
  const parts = (
    [
      ['CGST', ret.totalCgst],
      ['SGST', ret.totalSgst],
      ['IGST', ret.totalIgst],
      ['Cess', ret.totalCess],
    ] as const
  ).filter(([, v]) => Number(v ?? 0) > 0);
  if (!parts.length || !(Number(ret.taxableValue ?? 0) > 0)) return null;
  const gst = parts.map(([label, v]) => `${label} ${inr(v)}`).join(' · ');
  return ret.reverseCharge
    ? `Before GST ${inr(ret.taxableValue)}; ${gst} reversed under reverse charge (not refunded by the supplier)`
    : `Before GST ${inr(ret.taxableValue)} · ${gst}`;
}
