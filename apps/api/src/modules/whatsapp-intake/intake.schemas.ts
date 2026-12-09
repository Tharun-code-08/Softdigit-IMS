import { z } from 'zod';
import { WhatsAppIntakeDocType } from '@prisma/client';

/**
 * What the AI must return for each document type. The model only ever returns data in these shapes; code decides
 * what to do with it. Anything that does not parse is refused, never guessed at.
 */

/** A number as the model may write it: 1234.5, "1,234.50", "₹ 1234", "Rs.1234". Empty or null stays null. */
const amount = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/(rs\.?|inr|₹|\s|,)/gi, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : value;
  }
  return value;
}, z.number().finite().nullable());

const requiredAmount = amount.refine((n) => n !== null, 'is required');

const text = (max: number) =>
  z.preprocess((value) => (typeof value === 'string' ? value.trim() || null : value ?? null), z.string().max(max).nullable());

/** YYYY-MM-DD, or null. */
const date = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || null : value ?? null),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'is not a real date')
    .nullable(),
);

const party = z.object({
  name: text(200),
  gstin: text(20),
  phone: text(30),
  address: text(500),
});

export const purchaseBillLineSchema = z.object({
  name: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().min(1).max(300)),
  code: text(80),
  hsn: text(12),
  quantity: requiredAmount.refine((n) => (n ?? 0) > 0, 'must be more than 0'),
  unit: text(20),
  rate: requiredAmount.refine((n) => (n ?? 0) >= 0, 'cannot be negative'),
  discount: amount,
  /** Combined GST %, e.g. 18. */
  taxRate: amount,
  taxAmount: amount,
  /** The line total as printed (before or after tax, whichever the bill shows). */
  amount: amount,
  batch: text(60),
  expiry: date,
});

export const purchaseBillSchema = z.object({
  supplier: party,
  invoiceNumber: text(60),
  invoiceDate: date,
  lines: z.array(purchaseBillLineSchema).min(1, 'has no item lines').max(200),
  /** Sum of the lines before tax. */
  subtotal: amount,
  taxTotal: amount,
  roundOff: amount,
  grandTotal: amount,
});

export const paymentReceiptSchema = z.object({
  payer: party,
  amount: requiredAmount.refine((n) => (n ?? 0) > 0, 'must be more than 0'),
  paymentDate: date,
  /** cash, upi, bank transfer, card, cheque … as written. */
  method: text(40),
  /** UTR, transaction id or cheque number. */
  reference: text(80),
  /** The bill this pays, when the receipt names one. */
  invoiceNumber: text(60),
});

export const visitingCardSchema = z.object({
  name: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().min(1).max(200)),
  contactPerson: text(120),
  phone: text(30),
  altPhone: text(30),
  email: text(200),
  gstin: text(20),
  street: text(300),
  city: text(100),
  state: text(100),
  postalCode: text(12),
});

export type PurchaseBillData = z.infer<typeof purchaseBillSchema>;
export type PurchaseBillLine = z.infer<typeof purchaseBillLineSchema>;
export type PaymentReceiptData = z.infer<typeof paymentReceiptSchema>;
export type VisitingCardData = z.infer<typeof visitingCardSchema>;
export type ExtractedData = PurchaseBillData | PaymentReceiptData | VisitingCardData;

export const SCHEMAS: Partial<Record<WhatsAppIntakeDocType, z.ZodType>> = {
  PURCHASE_BILL: purchaseBillSchema,
  PAYMENT_RECEIPT: paymentReceiptSchema,
  VISITING_CARD: visitingCardSchema,
};

/** The JSON shape described to the model, per type (kept beside the Zod schema it must satisfy). */
export const SCHEMA_PROMPTS: Partial<Record<WhatsAppIntakeDocType, string>> = {
  PURCHASE_BILL: `{
  "supplier": { "name": string|null, "gstin": string|null, "phone": string|null, "address": string|null },
  "invoiceNumber": string|null,
  "invoiceDate": "YYYY-MM-DD"|null,
  "lines": [ { "name": string, "code": string|null, "hsn": string|null, "quantity": number, "unit": string|null,
               "rate": number (price per unit before tax), "discount": number|null, "taxRate": number|null (GST %),
               "taxAmount": number|null, "amount": number|null (line total as printed), "batch": string|null,
               "expiry": "YYYY-MM-DD"|null } ],
  "subtotal": number|null (before tax), "taxTotal": number|null, "roundOff": number|null, "grandTotal": number|null
}`,
  PAYMENT_RECEIPT: `{
  "payer": { "name": string|null, "gstin": string|null, "phone": string|null, "address": string|null },
  "amount": number, "paymentDate": "YYYY-MM-DD"|null, "method": string|null (cash, UPI, bank transfer, card, cheque),
  "reference": string|null (UTR / transaction id / cheque number), "invoiceNumber": string|null (the bill it pays)
}`,
  VISITING_CARD: `{
  "name": string (business or person), "contactPerson": string|null, "phone": string|null, "altPhone": string|null,
  "email": string|null, "gstin": string|null, "street": string|null, "city": string|null, "state": string|null,
  "postalCode": string|null
}`,
};

/** Pulls the JSON object out of a reply that may wrap it in a code fence or a sentence. */
export function jsonFromReply(reply: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(reply);
  const body = (fenced ? fenced[1] : reply).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The reply has no JSON object');
  return JSON.parse(body.slice(start, end + 1));
}

export type ParseOutcome<T> = { ok: true; data: T } | { ok: false; issues: string[] };

/** Validates a model reply against the type's schema. Malformed output is refused with the reasons. */
export function parseExtraction<T = ExtractedData>(type: WhatsAppIntakeDocType, reply: string): ParseOutcome<T> {
  const schema = SCHEMAS[type];
  if (!schema) return { ok: false, issues: [`${type} cannot be read yet`] };
  let raw: unknown;
  try {
    raw = jsonFromReply(reply);
  } catch (err) {
    return { ok: false, issues: [(err as Error).message] };
  }
  return validateData<T>(type, raw);
}

/** Validates data (from the model, or a person's correction) against the type's schema. */
export function validateData<T = ExtractedData>(type: WhatsAppIntakeDocType, raw: unknown): ParseOutcome<T> {
  const schema = SCHEMAS[type];
  if (!schema) return { ok: false, issues: [`${type} cannot be read yet`] };
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, data: result.data as T };
  return {
    ok: false,
    issues: result.error.issues.slice(0, 20).map((issue) => `${issue.path.join('.') || 'document'} ${issue.message}`),
  };
}
