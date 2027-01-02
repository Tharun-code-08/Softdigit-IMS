import { ForbiddenException, HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { RequestUser } from '@/common/types/request-user';
import { TRIAL_DOCUMENT_CAPS } from '@/common/plans/plan-config';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { PaymentsService } from '@/modules/payments/payments.service';
import { CreatePaymentDto } from '@/modules/payments/dto/create-payment.dto';
import { SupplierPaymentsService } from '@/modules/supplier-payments/supplier-payments.service';
import { CreateSupplierPaymentDto } from '@/modules/supplier-payments/dto/create-supplier-payment.dto';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { PreCommitTaskStepError, TaskExecutorService } from '../../../tasks/task-executor.service';
import { validateAsDto } from '../../../tasks/validate-payload';
import { businessToday } from '../business-date';
import { BILL_BY_BILL, OwedBillsService, amountText, dayText, oneLine, type OwedBill, type OwedSide } from '../owed-bills.service';
import { saidDate } from '../said-values';
import { ToolRefusal } from '../tool-refusal';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { referenceKey, withoutLongNumbers } from './payment-match';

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

/** A payment as it was said, and the bill it is for. */
type PaymentSaid = {
  bill: OwedBill;
  amount: Prisma.Decimal;
  /** What is still owed after it. */
  left: Prisma.Decimal;
  /** The day it was paid, when one was given. */
  paidOn?: string;
  /** What both kinds of payment are saved with. */
  common: Record<string, unknown>;
  /** The lines of the draft that say how and when it was paid. */
  facts: string[];
};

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

/** The day the money was paid, as YYYY-MM-DD; null when none was given. A payment of a day to come is no payment yet. */
function paidOn(raw: unknown): string | null | { clarify: string } {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return null;
  const today = businessToday();
  const day = saidDate(raw, today);
  if (!day) return { clarify: `"${String(raw).slice(0, 40)}" is not a date. Ask the person on which day it was paid.` };
  return day > today ? { clarify: `${dayText(day)} is still to come, so this payment cannot be recorded yet. Tell the person that, and ask on which day it was paid.` } : day;
}

/**
 * A payment that is refused (paid meanwhile, a closed month, the trial's cap) was not recorded: both services save in one transaction, and
 * what follows it throws nothing. Any other failure leaves it open.
 */
async function orNothingRecorded<T>(record: () => Promise<T>): Promise<T> {
  try {
    return await record();
  } catch (err) {
    if (err instanceof ToolRefusal || (err instanceof HttpException && err.getStatus() < 500)) throw new PreCommitTaskStepError(err.message);
    throw err;
  }
}

/**
 * AI-4 write tools that move money: a receipt from a customer against an invoice, and a payment to a supplier
 * against a bill. Like every write tool they only draft; approving runs PaymentsService / SupplierPaymentsService
 * as the approving user, exactly as the REST routes do (shop scope, open-balance check, serializable transaction,
 * ledger posting, audit). On top of that:
 * - `stepUp`: in the phone app the approval needs a fresh step-up pass (fingerprint / face / PIN), as the REST route;
 *   the tool is never offered on WhatsApp, which cannot give one.
 * - The amount is checked against what is still owed when drafting, and again by the service when it runs.
 * - Each draft carries its own idempotency key, so a retried approval cannot record the money twice.
 * - A photographed receipt or slip only fills in a draft. The bill is found from what stands on it, and asked about when that is not sure;
 *   the same reference a second time makes a draft only after the person said that it is another payment.
 * - The trial's payment cap (TRIAL_DOCUMENT_CAPS.payments) applies as it does on the REST route.
 */
@Injectable()
export class PaymentWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly owed: OwedBillsService,
    private readonly payments: PaymentsService,
    private readonly supplierPayments: SupplierPaymentsService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  onModuleInit(): void {
    const how = {
      amount: { type: 'number', description: 'The amount that was said or stands on the paper. Leave it out only when the person gave the number of the bill and it is paid in full' },
      method: { type: 'string', enum: Object.keys(PAYMENT_METHODS), description: 'How the money was paid, when it was said or stands on the paper' },
      reference: { type: 'string', description: 'UTR, cheque or transaction number. Never the number of a card' },
      paid_on: { type: 'string', description: 'The day it was paid, YYYY-MM-DD, when it was said or stands on the paper' },
      is_another: { type: 'boolean', description: 'Only after the person was asked and said that this is another payment than the one already recorded with the same reference' },
    };

    this.registry.register({
      name: 'record_customer_payment',
      id: RECORD_PAYMENT,
      description:
        'Draft a payment RECEIVED from a customer on one of their invoices, for the user to approve. This does NOT record it. ' +
        'Use it for words ("Kumar paid 5,000 by UPI") and for a payment note whose money came from a customer. Give invoice_number when the person or the paper names the invoice; ' +
        'otherwise the customer and the amount: the app finds the invoice, or says what to ask. Never pick an invoice yourself. One invoice per draft.',
      inputSchema: {
        type: 'object',
        properties: {
          invoice_number: { type: 'string', description: 'The number of the invoice, as said or written' },
          invoice_id: { type: 'string', description: 'The id, when an earlier answer of this tool gave it' },
          customer: { type: 'string', description: 'The customer who paid, as said or written' },
          ...how,
        },
        required: [],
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
        'Draft a payment MADE to a supplier on one of their bills, for the user to approve. This does NOT record it. ' +
        'Use it for words ("paid Acme 2,000 by cheque") and for a payment note whose money went to a supplier. Give bill_number when the person or the paper names the bill (our number, or the supplier’s own invoice number); ' +
        'otherwise the supplier and the amount: the app finds the bill, or says what to ask. Never pick a bill yourself. One bill per draft.',
      inputSchema: {
        type: 'object',
        properties: {
          bill_number: { type: 'string', description: 'The number of the bill, or the supplier’s invoice number on it' },
          bill_id: { type: 'string', description: 'The id, when an earlier answer of this tool gave it' },
          supplier: { type: 'string', description: 'The supplier who was paid, as said or written' },
          ...how,
        },
        required: [],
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
      run: (user, payload) =>
        orNothingRecorded(async () => {
          await this.assertTrialCap(user);
          await this.assertNotRecorded(user, 'customer', payload);
          return this.payments.create(user, await validateAsDto(CreatePaymentDto, payload));
        }),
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
      run: (user, payload) =>
        orNothingRecorded(async () => {
          await this.assertTrialCap(user);
          await this.assertNotRecorded(user, 'supplier', payload);
          return this.supplierPayments.create(user, await validateAsDto(CreateSupplierPaymentDto, payload));
        }),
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
    const said = await this.read(ctx, 'customer', input);
    if ('clarify' in said) return said;
    const { bill: invoice, amount, left, common, facts } = said;
    return this.draft(ctx, RECORD_PAYMENT, { invoiceId: invoice.id, ...common, ...(said.paidOn ? { receiptDate: said.paidOn } : {}), idempotencyKey: `ai-pay-${randomUUID()}` }, [
      `💰 *Record a payment from a customer*`,
      `Invoice: ${invoice.number}${invoice.party ? ` (${invoice.party})` : ''}`,
      ...(invoice.shop ? [`Shop: ${invoice.shop}`] : []),
      `Amount received: ${amountText(amount, invoice.currency)}`,
      `Still owed after this: ${amountText(left, invoice.currency)}${left.lte(0) ? ' (paid in full)' : ''}`,
      ...facts,
    ]);
  }

  private async draftSupplierPayment(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    const said = await this.read(ctx, 'supplier', input);
    if ('clarify' in said) return said;
    const { bill, amount, left, common, facts } = said;
    return this.draft(ctx, RECORD_SUPPLIER_PAYMENT, { supplierBillId: bill.id, ...common, ...(said.paidOn ? { paymentDate: said.paidOn } : {}), idempotencyKey: `ai-spay-${randomUUID()}` }, [
      `💸 *Record a payment to a supplier*`,
      `Bill: ${bill.number}${bill.theirNumber ? ` (their invoice ${bill.theirNumber})` : ''}${bill.party ? `, ${bill.party}` : ''}`,
      ...(bill.shop ? [`Shop: ${bill.shop}`] : []),
      `Amount paid: ${amountText(amount, bill.currency)}`,
      `Still owed after this: ${amountText(left, bill.currency)}${left.lte(0) ? ' (paid in full)' : ''}`,
      ...facts,
    ]);
  }

  private async draft(ctx: AgentToolContext, type: string, payload: Record<string, unknown>, lines: string[]): Promise<unknown> {
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId!,
      conversationId: ctx.conversationId!,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type,
      payload,
      summary: [...lines, '', 'Approving records the money straight away. On the phone you confirm it’s you first.'].join('\n'),
      steps: [type],
    });
    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created; the user approves it on the card in the app. Say in one line that it is ready to review.',
    };
  }

  /** What was said about a payment, held against the one bill it is for; or the question that is left. Nothing in it is guessed. */
  private async read(ctx: AgentToolContext, side: OwedSide, input: Record<string, unknown>): Promise<PaymentSaid | { clarify: string }> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Payments can only be drafted in a chat conversation');
    const isCustomer = side === 'customer';
    const hasAmount = input.amount !== undefined && input.amount !== null && input.amount !== '';
    const asked = positiveAmount(input.amount);
    if (hasAmount && !asked) return { clarify: 'The amount must be a number above zero. Ask the user for it.' };
    const day = paidOn(input.paid_on);
    if (day && typeof day === 'object') return day;
    const written = text(input, 'reference')?.replace(/\s+/g, ' ');
    const reference = written && withoutLongNumbers(written).trim();

    // Looked for before the bill: a slip that was recorded would otherwise find the next bill that is open.
    const earlier = reference ? await this.recordedWith(ctx.user, side, reference) : null;
    // The person has to have been asked just now. That payment may stand in the chat anyway, from when it was recorded here.
    const question = ctx.said?.assistant.at(-1) ?? '';
    const isAnother = input.is_another === true && Boolean(earlier && question.includes(earlier.number) && /[?？]/.test(question));
    if (earlier && !isAnother) {
      return {
        clarify:
          `A payment with the reference ${reference} is already recorded: ${earlier.number}, ${earlier.about}. Nothing was drafted. Ask the person, naming ${earlier.number}, whether this is another payment. ` +
          'Only once they said that it is, call this tool again with is_another true.',
      };
    }

    const number = text(input, isCustomer ? 'invoice_number' : 'bill_number', 60);
    const id = text(input, isCustomer ? 'invoice_id' : 'bill_id', 60);
    const party = text(input, side);
    if (party && !number && !id && !asked) return { clarify: `Ask how much was paid${isCustomer ? ` by ${party}` : ` to ${party}`}.` };
    // Only among the shops where the person may record a payment: their role can be smaller in one.
    const payer: RequestUser = { ...ctx.user, routePermissions: { all: [], any: [...PAYMENT_PERMISSIONS] } };
    const meant = await this.owed.meant(payer, side, { id, number, party, amount: asked ?? undefined });
    if ('clarify' in meant) return meant;
    const { bill } = meant;
    const name = `${isCustomer ? 'Invoice' : 'Bill'} ${bill.number}`;
    if (bill.status === 'DRAFT' || bill.status === 'VOID') return { clarify: `${name} is ${bill.status.toLowerCase()}, so no payment can be recorded on it.` };
    if (bill.open.lte(0)) return { clarify: `${name} is already fully paid.` };
    const amount = asked ?? bill.open;
    if (amount.gt(bill.open)) {
      return { clarify: `Only ${amountText(bill.open, bill.currency)} is still owed on ${bill.number}, which is less than ${amountText(amount, bill.currency)}. Ask the user to check the amount. ${BILL_BY_BILL}` };
    }

    const method = methodCode(input.method);
    return {
      bill,
      amount,
      left: bill.open.sub(amount),
      paidOn: day ?? undefined,
      // The shop is there for the module check at Approve, `isAnother` for the look at the reference then.
      common: { shopId: bill.shopId, amount: amount.toNumber(), ...(method ? { method } : {}), ...(reference ? { reference } : {}), ...(earlier ? { isAnother: true } : {}), remarks: 'Recorded with Ask AI' },
      facts: [
        ...(day ? [`Paid on: ${dayText(day)}`] : []),
        ...(method ? [`Method: ${PAYMENT_METHODS[method]}`] : []),
        ...(reference ? [`Reference: ${reference}`] : []),
        ...(reference !== written ? ['A number of 13 digits or more was left out of the reference, as it can be the number of a card.'] : []),
        ...(earlier ? [`⚠️ ${earlier.number} (${earlier.about}) has the same reference. This one is recorded as another payment.`] : []),
      ],
    };
  }

  /** A payment that was recorded with this reference and not taken back, among those the person may see. */
  private async recordedWith(user: RequestUser, side: OwedSide, reference: string): Promise<{ number: string; about: string } | null> {
    const key = referenceKey(reference);
    if (!key) return null;
    // By its end, as the two may be written with other spaces; the whole is compared here.
    const query = { search: key.slice(-4), take: 100 };
    if (side === 'customer') {
      const { data } = await this.payments.list(user, query);
      const row = data.find((one) => !one.reversedAt && referenceKey(one.reference) === key);
      return row ? { number: row.receiptNumber, about: `${amountText(row.amount, row.currency)} on ${row.invoice.invoiceNumber}, ${oneLine(row.walkInName ?? row.customer.customerName)}` } : null;
    }
    const { data } = await this.supplierPayments.list(user, query);
    const row = data.find((one) => !one.reversedAt && referenceKey(one.reference) === key);
    return row ? { number: row.paymentNumber, about: `${amountText(row.amount, row.currency)} on ${row.supplierBill.billNumber}, ${oneLine(row.oneTimeSupplierName ?? row.supplier.supplierName)}` } : null;
  }

  /** The same slip may have been recorded between the draft and its approval, by somebody else. */
  private async assertNotRecorded(user: RequestUser, side: OwedSide, payload: Record<string, unknown>): Promise<void> {
    if (typeof payload.reference !== 'string' || payload.isAnother === true) return;
    const earlier = await this.recordedWith(user, side, payload.reference);
    if (earlier) throw new PreCommitTaskStepError(`A payment with the reference ${payload.reference} was recorded meanwhile: ${earlier.number}, ${earlier.about}.`);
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
