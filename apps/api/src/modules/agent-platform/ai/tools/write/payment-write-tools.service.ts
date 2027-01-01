import { ForbiddenException, Injectable, OnModuleInit } from '@nestjs/common';
import { InvoiceStatus, Prisma, SupplierBillStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { RequestUser } from '@/common/types/request-user';
import { TRIAL_DOCUMENT_CAPS } from '@/common/plans/plan-config';
import { invoiceOpenBalance, supplierBillOpenBalance } from '@/common/utils/invoice-balance';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { PaymentsService } from '@/modules/payments/payments.service';
import { CreatePaymentDto } from '@/modules/payments/dto/create-payment.dto';
import { SupplierBillsService } from '@/modules/supplier-bills/supplier-bills.service';
import { SupplierPaymentsService } from '@/modules/supplier-payments/supplier-payments.service';
import { CreateSupplierPaymentDto } from '@/modules/supplier-payments/dto/create-supplier-payment.dto';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { validateAsDto } from '../../../tasks/validate-payload';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';

export const RECORD_PAYMENT = 'payments.record_customer_payment';
export const RECORD_SUPPLIER_PAYMENT = 'payments.record_supplier_payment';

/** The methods the payment screens offer, with their words. */
export const PAYMENT_METHODS: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  NEFT: 'NEFT',
  RTGS: 'RTGS',
  IMPS: 'IMPS',
  OTHER: 'Other',
};

/** The same permissions as POST /payments and POST /supplier-payments (@RequireAnyPermission). */
const PAYMENT_PERMISSIONS = ['shop:write', 'billing:write'] as const;

type Decimalish = Prisma.Decimal.Value;
type InvoiceRow = { id: string; invoiceNumber: string; status: InvoiceStatus; totalValue: Decimalish; paidValue: Decimalish; creditedValue: Decimalish | null; currency: string | null; customer?: { customerName: string } | null };
type BillRow = { id: string; billNumber: string; supplierInvoiceNumber: string | null; status: SupplierBillStatus; totalValue: Decimalish; paidValue: Decimalish; debitedValue: Decimalish | null; tdsAmount: Decimalish | null; currency: string | null; supplier?: { supplierName: string } | null };

/** "₹1,200.50", or "USD 1,200.50" for another currency. */
export function amountText(value: Decimalish, currency?: string | null): string {
  const n = Number(new Prisma.Decimal(value).toFixed(2));
  const text = n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return !currency || currency === 'INR' ? `₹${text}` : `${currency} ${text}`;
}

/** The method code for what the user said ("upi", "bank transfer", "gpay" → UPI), or null. */
export function methodCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const key = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (PAYMENT_METHODS[key]) return key;
  if (/^(GPAY|GOOGLE_PAY|PHONEPE|PAYTM|BHIM)$/.test(key)) return 'UPI';
  if (/^(BANK|TRANSFER|NET_BANKING|NETBANKING)$/.test(key)) return 'BANK_TRANSFER';
  if (/^(CHECK|CHQ)$/.test(key)) return 'CHEQUE';
  if (/^(DEBIT_CARD|CREDIT_CARD)$/.test(key)) return 'CARD';
  return null;
}

/** A positive amount with at most two decimals, or null. */
function positiveAmount(raw: unknown): Prisma.Decimal | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,₹\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Prisma.Decimal(n).toDecimalPlaces(2);
}

const text = (input: Record<string, unknown>, key: string, max = 100): string | undefined => {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
};

/**
 * AI-4 write tools that move money: a receipt from a customer against an invoice, and a payment to a supplier
 * against a bill. Like every write tool they only draft; approving runs PaymentsService / SupplierPaymentsService
 * as the approving user, exactly as the REST routes do (shop scope, open-balance check, serializable transaction,
 * ledger posting, audit). On top of that:
 * - `stepUp`: in the phone app the approval needs a fresh step-up pass (fingerprint / face / PIN), as the REST route;
 *   the tool is never offered on WhatsApp, which cannot give one.
 * - The amount is checked against what is still owed when drafting, and again by the service when it runs.
 * - Each draft carries its own idempotency key, so a retried approval cannot record the money twice.
 * - The trial's payment cap (TRIAL_DOCUMENT_CAPS.payments) applies as it does on the REST route.
 */
@Injectable()
export class PaymentWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly invoices: InvoicesService,
    private readonly bills: SupplierBillsService,
    private readonly payments: PaymentsService,
    private readonly supplierPayments: SupplierPaymentsService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  onModuleInit(): void {
    const methodSchema = { type: 'string', enum: Object.keys(PAYMENT_METHODS), description: 'How the money was paid' };

    this.registry.register({
      name: 'record_customer_payment',
      id: RECORD_PAYMENT,
      description:
        'Draft a payment RECEIVED from a customer against one of their invoices, for the user to approve. This does NOT record ' +
        'it. Required: invoice_number (exact, e.g. INV-0042; use the invoice tools to find it). amount defaults to everything ' +
        'still owed on the invoice. Optional: method, reference (UTR, cheque number). One invoice per draft.',
      inputSchema: {
        type: 'object',
        properties: {
          invoice_number: { type: 'string', description: 'Exact invoice number' },
          amount: { type: 'number', description: 'Amount received; leave out for the full amount still owed' },
          method: methodSchema,
          reference: { type: 'string', description: 'UTR, cheque or transaction number' },
        },
        required: ['invoice_number'],
      },
      requiredPermission: PAYMENT_PERMISSIONS,
      featureFlag: 'sales',
      requiredModule: 'payments',
      version: 1,
      confirmationRequired: true,
      stepUp: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftCustomerPayment(ctx, input),
    });

    this.registry.register({
      name: 'record_supplier_payment',
      id: RECORD_SUPPLIER_PAYMENT,
      description:
        'Draft a payment MADE to a supplier against one of their bills, for the user to approve. This does NOT record it. ' +
        'Required: bill_number (our bill number, or the supplier’s own invoice number on it). amount defaults to everything ' +
        'still owed on the bill. Optional: method, reference. One bill per draft.',
      inputSchema: {
        type: 'object',
        properties: {
          bill_number: { type: 'string', description: 'Exact bill number, or the supplier invoice number on the bill' },
          amount: { type: 'number', description: 'Amount paid; leave out for the full amount still owed' },
          method: methodSchema,
          reference: { type: 'string', description: 'UTR, cheque or transaction number' },
        },
        required: ['bill_number'],
      },
      requiredPermission: PAYMENT_PERMISSIONS,
      featureFlag: 'purchase',
      requiredModule: 'supplier-payments',
      version: 1,
      confirmationRequired: true,
      stepUp: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftSupplierPayment(ctx, input),
    });

    this.executor.registerRunner({
      name: RECORD_PAYMENT,
      run: async (user, payload) => {
        await this.assertTrialCap(user);
        return this.payments.create(user, await validateAsDto(CreatePaymentDto, payload));
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Recording the payment returned an unexpected result');
      },
      describe: (result) => {
        const r = result as { receiptNumber?: string; amount: Decimalish; invoice?: { invoiceNumber?: string; currency?: string | null } };
        return `✅ Payment of ${amountText(r.amount, r.invoice?.currency)} recorded on invoice ${r.invoice?.invoiceNumber ?? ''}${r.receiptNumber ? ` (receipt ${r.receiptNumber})` : ''}.`;
      },
    });

    this.executor.registerRunner({
      name: RECORD_SUPPLIER_PAYMENT,
      run: async (user, payload) => {
        await this.assertTrialCap(user);
        return this.supplierPayments.create(user, await validateAsDto(CreateSupplierPaymentDto, payload));
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Recording the payment returned an unexpected result');
      },
      describe: (result) => {
        const r = result as { paymentNumber?: string; amount: Decimalish; supplierBill?: { billNumber?: string; currency?: string | null; supplier?: { supplierName?: string } } };
        return `✅ Payment of ${amountText(r.amount, r.supplierBill?.currency)} to ${r.supplierBill?.supplier?.supplierName ?? 'the supplier'} recorded on bill ${r.supplierBill?.billNumber ?? ''}${r.paymentNumber ? ` (${r.paymentNumber})` : ''}.`;
      },
    });
  }

  private async draftCustomerPayment(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Payments can only be drafted in a chat conversation');
    const number = text(input, 'invoice_number', 60);
    if (!number) return { clarify: 'Ask which invoice the payment is for (its number).' };

    // A number of digits alone also finds the bills of customers with those digits in their phone number: read the most
    // a page holds, so that they do not push the invoice out.
    const { data } = await this.invoices.list(ctx.user, { search: number, take: 100 });
    const invoice = (data as InvoiceRow[]).find((row) => row.invoiceNumber.toLowerCase() === number.toLowerCase());
    if (!invoice) return { clarify: `No invoice numbered "${number}" was found. Ask the user to check the number.` };
    if (invoice.status === InvoiceStatus.DRAFT || invoice.status === InvoiceStatus.VOID) {
      return { clarify: `Invoice ${invoice.invoiceNumber} is ${invoice.status.toLowerCase()}, so no payment can be recorded on it.` };
    }
    const open = invoiceOpenBalance(invoice);
    if (open.lte(0)) return { clarify: `Invoice ${invoice.invoiceNumber} is already fully paid.` };

    const amount = this.amountFor(input, open, invoice.currency);
    if (typeof amount === 'object' && 'clarify' in amount) return amount;
    const method = methodCode(input.method);
    const reference = text(input, 'reference');
    const payload = {
      invoiceId: invoice.id,
      amount: amount.toNumber(),
      ...(method ? { method } : {}),
      ...(reference ? { reference } : {}),
      remarks: `Recorded with Ask AI`,
      idempotencyKey: `ai-pay-${randomUUID()}`,
    };
    const left = open.sub(amount);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: RECORD_PAYMENT,
      payload,
      summary: [
        `💰 *Record a payment from a customer*`,
        `Invoice: ${invoice.invoiceNumber}${invoice.customer ? ` (${invoice.customer.customerName})` : ''}`,
        `Amount received: ${amountText(amount, invoice.currency)}`,
        `Still owed after this: ${amountText(left, invoice.currency)}${left.lte(0) ? ' (paid in full)' : ''}`,
        ...(method ? [`Method: ${PAYMENT_METHODS[method]}`] : []),
        ...(reference ? [`Reference: ${reference}`] : []),
        '',
        'Approving records the money straight away. On the phone you confirm it’s you first.',
      ].join('\n'),
      steps: [RECORD_PAYMENT],
    });
    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created; the user approves it on the card in the app. Say in one line that it is ready to review.',
    };
  }

  private async draftSupplierPayment(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Payments can only be drafted in a chat conversation');
    const number = text(input, 'bill_number', 60);
    if (!number) return { clarify: 'Ask which supplier bill the payment is for (its number).' };

    const { data } = await this.bills.list(ctx.user, { search: number, take: 10 });
    const rows = data as BillRow[];
    const lower = number.toLowerCase();
    const matches = rows.filter((row) => row.billNumber.toLowerCase() === lower || row.supplierInvoiceNumber?.toLowerCase() === lower);
    if (!matches.length) return { clarify: `No supplier bill numbered "${number}" was found. Ask the user to check the number.` };
    if (matches.length > 1) {
      return { clarify: `"${number}" matches ${matches.length} bills (${matches.map((b) => `${b.billNumber} from ${b.supplier?.supplierName ?? 'a supplier'}`).join(', ')}). Ask which one.` };
    }
    const bill = matches[0];
    if (bill.status === SupplierBillStatus.DRAFT || bill.status === SupplierBillStatus.VOID) {
      return { clarify: `Bill ${bill.billNumber} is ${bill.status.toLowerCase()}, so no payment can be recorded on it.` };
    }
    const open = supplierBillOpenBalance(bill);
    if (open.lte(0)) return { clarify: `Bill ${bill.billNumber} is already fully paid.` };

    const amount = this.amountFor(input, open, bill.currency);
    if (typeof amount === 'object' && 'clarify' in amount) return amount;
    const method = methodCode(input.method);
    const reference = text(input, 'reference');
    const payload = {
      supplierBillId: bill.id,
      amount: amount.toNumber(),
      ...(method ? { method } : {}),
      ...(reference ? { reference } : {}),
      remarks: `Recorded with Ask AI`,
      idempotencyKey: `ai-spay-${randomUUID()}`,
    };
    const left = open.sub(amount);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: RECORD_SUPPLIER_PAYMENT,
      payload,
      summary: [
        `💸 *Record a payment to a supplier*`,
        `Bill: ${bill.billNumber}${bill.supplierInvoiceNumber ? ` (their invoice ${bill.supplierInvoiceNumber})` : ''}${bill.supplier ? `, ${bill.supplier.supplierName}` : ''}`,
        `Amount paid: ${amountText(amount, bill.currency)}`,
        `Still owed after this: ${amountText(left, bill.currency)}${left.lte(0) ? ' (paid in full)' : ''}`,
        ...(method ? [`Method: ${PAYMENT_METHODS[method]}`] : []),
        ...(reference ? [`Reference: ${reference}`] : []),
        '',
        'Approving records the money straight away. On the phone you confirm it’s you first.',
      ].join('\n'),
      steps: [RECORD_SUPPLIER_PAYMENT],
    });
    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created; the user approves it on the card in the app. Say in one line that it is ready to review.',
    };
  }

  /** The amount to draft: what the user said, or everything still owed; never more than that. */
  private amountFor(input: Record<string, unknown>, open: Prisma.Decimal, currency: string | null): Prisma.Decimal | { clarify: string } {
    if (input.amount === undefined || input.amount === null || input.amount === '') return open;
    const amount = positiveAmount(input.amount);
    if (!amount) return { clarify: 'The amount must be a number above zero. Ask the user for it.' };
    if (amount.gt(open)) return { clarify: `Only ${amountText(open, currency)} is still owed, which is less than ${amountText(amount, currency)}. Ask the user to check the amount.` };
    return amount;
  }

  /** The trial's payment cap, as @TrialDocumentCap('payments') applies it on the REST routes. */
  private async assertTrialCap(user: RequestUser): Promise<void> {
    if (!user.companyId) return;
    if ((await this.subscriptions.currentPlan(user.companyId)) !== 'TRIAL') return;
    const { limit, label } = TRIAL_DOCUMENT_CAPS.payments;
    if ((await this.subscriptions.trialDocumentCount(user.companyId, 'payments')) >= limit) {
      throw new ForbiddenException(`The trial allows up to ${limit} ${label}. Subscribe to add more.`);
    }
  }
}
