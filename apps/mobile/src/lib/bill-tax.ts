/** The GST of a customer's bill, by its kinds. Pure, tested in bill-tax.test.ts. */
export type BillTax = { taxAmount?: number; cgst?: number; sgst?: number; igst?: number; cess?: number };

const paise = (value: number) => Math.round(value * 100);

/** One line for each kind that is on it. An older bill has only its tax as a whole, and so has one whose kinds do not come to that: the lines have to add up. */
export function taxRows({ taxAmount = 0, cgst = 0, sgst = 0, igst = 0, cess = 0 }: BillTax): { label: string; amount: number }[] {
  const kinds = [{ label: 'CGST', amount: cgst }, { label: 'SGST', amount: sgst }, { label: 'IGST', amount: igst }, { label: 'Cess', amount: cess }].filter(({ amount }) => amount !== 0);
  if (kinds.length > 0 && kinds.reduce((sum, { amount }) => sum + paise(amount), 0) === paise(taxAmount)) return kinds;
  return taxAmount ? [{ label: 'Tax', amount: taxAmount }] : [];
}
