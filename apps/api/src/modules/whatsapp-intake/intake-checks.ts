import { ALLOWED_GST_RATES } from '../../common/utils/gst-engine';
import { isValidGstin } from '../../common/utils/gstin';
import type { PaymentReceiptData, PurchaseBillData, VisitingCardData } from './intake.schemas';

/**
 * Checks on what was read, before anything is applied. An `error` stops the document going ahead from WhatsApp (a
 * person looks at it in the Inbox); a `warning` is shown but does not stop it.
 */
export type IntakeIssue = { code: string; severity: 'error' | 'warning'; message: string; line?: number };

export type BillTotals = { subtotal: number; tax: number; total: number };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Rupee rounding and per-line rounding: within ₹1, or 0.1% of the amount on large bills, counts as equal. */
export function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.001);
}

/** A line's value before tax: quantity × rate, less its discount. */
export function lineBase(line: { quantity: number | null; rate: number | null; discount: number | null }): number {
  return round2((line.quantity ?? 0) * (line.rate ?? 0) - (line.discount ?? 0));
}

/** A line's tax: the printed amount when there is one, else base × rate. */
export function lineTax(line: { quantity: number | null; rate: number | null; discount: number | null; taxRate: number | null; taxAmount: number | null }): number {
  if (line.taxAmount !== null && line.taxAmount !== undefined) return round2(line.taxAmount);
  return round2((lineBase(line) * (line.taxRate ?? 0)) / 100);
}

/** Totals worked out from the lines, as the bill should show them. */
export function billTotals(data: PurchaseBillData): BillTotals {
  const subtotal = round2(data.lines.reduce((sum, line) => sum + lineBase(line), 0));
  const tax = round2(data.lines.reduce((sum, line) => sum + lineTax(line), 0));
  return { subtotal, tax, total: round2(subtotal + tax + (data.roundOff ?? 0)) };
}

/** Do the lines, tax and totals of a purchase bill add up? */
export function checkPurchaseBill(data: PurchaseBillData, today = new Date()): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  data.lines.forEach((line, index) => {
    const n = index + 1;
    const base = lineBase(line);
    if (base < 0) issues.push({ code: 'line_negative', severity: 'error', line: n, message: `Line ${n}: the discount is more than the line's value.` });
    if (line.taxRate !== null && !(ALLOWED_GST_RATES as readonly number[]).includes(line.taxRate)) {
      issues.push({ code: 'line_tax_rate', severity: 'warning', line: n, message: `Line ${n}: ${line.taxRate}% is not a GST rate.` });
    }
    if (line.taxRate !== null && line.taxAmount !== null && !close((base * line.taxRate) / 100, line.taxAmount)) {
      issues.push({ code: 'line_tax_mismatch', severity: 'warning', line: n, message: `Line ${n}: tax ${line.taxAmount} is not ${line.taxRate}% of ${base}.` });
    }
    if (line.amount !== null) {
      const withTax = base + lineTax(line);
      if (!close(line.amount, base) && !close(line.amount, withTax)) {
        issues.push({ code: 'line_amount_mismatch', severity: 'warning', line: n, message: `Line ${n}: ${line.quantity} × ${line.rate} does not come to the printed ${line.amount}.` });
      }
    }
  });

  const totals = billTotals(data);
  if (data.subtotal !== null && !close(totals.subtotal, data.subtotal)) {
    issues.push({ code: 'subtotal_mismatch', severity: 'error', message: `The lines add up to ${totals.subtotal}, but the bill's subtotal is ${data.subtotal}.` });
  }
  if (data.taxTotal !== null && !close(totals.tax, data.taxTotal)) {
    issues.push({ code: 'tax_mismatch', severity: 'error', message: `Tax on the lines is ${totals.tax}, but the bill shows ${data.taxTotal}.` });
  }
  if (data.grandTotal !== null) {
    const expected = round2((data.subtotal ?? totals.subtotal) + (data.taxTotal ?? totals.tax) + (data.roundOff ?? 0));
    if (!close(expected, data.grandTotal)) {
      issues.push({ code: 'total_mismatch', severity: 'error', message: `Subtotal + tax is ${expected}, but the bill's total is ${data.grandTotal}.` });
    }
  } else {
    issues.push({ code: 'total_missing', severity: 'warning', message: 'No grand total could be read; the total is worked out from the lines.' });
  }
  if (!data.invoiceNumber) issues.push({ code: 'invoice_number_missing', severity: 'error', message: "The supplier's invoice number could not be read." });
  if (data.invoiceDate && Date.parse(`${data.invoiceDate}T00:00:00Z`) > today.getTime() + 24 * 3_600_000) {
    issues.push({ code: 'invoice_date_future', severity: 'error', message: `The invoice date ${data.invoiceDate} is in the future.` });
  }
  if (!data.supplier.name && !data.supplier.gstin) issues.push({ code: 'supplier_missing', severity: 'error', message: 'The supplier could not be read.' });
  if (data.supplier.gstin && !isValidGstin(data.supplier.gstin)) {
    issues.push({ code: 'supplier_gstin_invalid', severity: 'warning', message: `${data.supplier.gstin} is not a valid GSTIN; it is left off.` });
  }
  return issues;
}

export function checkPaymentReceipt(data: PaymentReceiptData, today = new Date()): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  if (data.paymentDate && Date.parse(`${data.paymentDate}T00:00:00Z`) > today.getTime() + 24 * 3_600_000) {
    issues.push({ code: 'payment_date_future', severity: 'error', message: `The payment date ${data.paymentDate} is in the future.` });
  }
  if (!data.reference) issues.push({ code: 'reference_missing', severity: 'warning', message: 'No transaction reference (UTR or cheque number) could be read.' });
  return issues;
}

export function checkVisitingCard(data: VisitingCardData): IntakeIssue[] {
  const issues: IntakeIssue[] = [];
  if (!data.phone && !data.email) issues.push({ code: 'contact_missing', severity: 'warning', message: 'The card has no phone number or email.' });
  if (data.gstin && !isValidGstin(data.gstin)) issues.push({ code: 'gstin_invalid', severity: 'warning', message: `${data.gstin} is not a valid GSTIN; it is left off.` });
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) issues.push({ code: 'email_invalid', severity: 'warning', message: `${data.email} is not an email address; it is left off.` });
  return issues;
}

export function hasErrors(issues: readonly IntakeIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}

/** "4,500.00" in Indian grouping. */
export function rupees(n: number): string {
  return `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
