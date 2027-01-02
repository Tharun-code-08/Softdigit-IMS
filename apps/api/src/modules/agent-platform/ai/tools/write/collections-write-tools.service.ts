import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isEmail } from 'class-validator';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { requireCompanyId } from '@/common/utils/shop-scope';
import { PaymentRequestDto } from '@/modules/accounting/collections/collections.controller';
import { CollectionsService } from '@/modules/accounting/collections/collections.service';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { PrismaService } from '@/prisma/prisma.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { PreCommitTaskStepError, TaskExecutorService } from '../../../tasks/task-executor.service';
import { validateAsDto } from '../../../tasks/validate-payload';
import { businessDate, businessToday } from '../business-date';
import { OwedBillsService, amountText, dayText, oneLine, type OwedBill } from '../owed-bills.service';
import { saidNumber } from '../said-values';
import { ToolRefusal } from '../tool-refusal';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';

export const ASK_FOR_PAYMENT = 'collections.payment_request';
export const ASK_FOR_PAYMENT_TOOL = 'ask_for_payment';

/** As POST /accounting/payment-requests: the right, the module and the plan's feature. */
const RIGHT = 'accounting:post';
const FEATURE = 'accounting_standard';
const MOST_LETTERS = 500;
const DAY_MS = 86_400_000;
/** The customer's email has no link to pay, and none goes in through the message either. */
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S/i;

/** Added to the assistant's instructions only for somebody who is offered the tool. */
export const COLLECTIONS_SECTION = `*Asking for payment*: "remind Kumar", "ask Kumar to pay INV-0042", "Kumar ko payment yaad dilao" = ask_for_payment, with the customer and, when it was named, the invoice. It drafts ONE email to the customer about ONE invoice, for what is open on it. Nothing goes out before the person approves it, so never write that a customer was reminded, asked or emailed. Several customers or invoices are one draft after the other. "When did we last ask Kumar?" is a question and no wish to send: open_record of the customer or the invoice says it.`;
export const collectionsSection = (tools: ReadonlyArray<{ name: string }>): string => (tools.some(({ name }) => name === ASK_FOR_PAYMENT_TOOL) ? `\n\n${COLLECTIONS_SECTION}` : '');

/** What the person is shown, and so the only thing that may go out. */
type AskPayload = {
  invoiceId: string;
  shopId: string;
  invoiceNumber: string;
  customerName: string;
  currency: string;
  /** All that was open on the invoice. */
  open: string;
  /** A part of it, when only a part is asked for. */
  amount?: number;
  recipient: string;
  /** The address was written in the chat. Otherwise it is the customer's own. */
  isTyped: boolean;
  /** The last request for this invoice, which the draft names; null when there was none. */
  lastRequestId: string | null;
  message?: string;
};

const text = (value: unknown, most = 100): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, most) : undefined);

/** Whether the person wrote this address in the chat, as a word of its own. */
export function typedInChat(said: AgentToolContext['said'], address: string): boolean {
  const wanted = address.toLowerCase();
  return Boolean(said?.person.some((message) => message.toLowerCase().split(/[\s,;:<>()[\]{}"'`*“”‘’]+/).some((word) => word.replace(/[.!?|।]+$/, '') === wanted)));
}

/**
 * Asking a customer by email to pay one invoice, as "Ask for payment" on its page does: the same service, right, module, plan and daily
 * limit of mail. The tool only drafts. What is approved is what goes out: when the open amount or the address has changed since, or the
 * customer was asked by somebody else, nothing is sent. One draft sends one email, whatever is tapped or repeated.
 */
@Injectable()
export class CollectionsWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly owed: OwedBillsService,
    private readonly collections: CollectionsService,
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  private readonly available = async (user: RequestUser): Promise<boolean> =>
    Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'accounting')) && (await this.subscriptions.isEntitled(user.companyId!, FEATURE));

  onModuleInit(): void {
    this.registry.register({
      name: ASK_FOR_PAYMENT_TOOL,
      id: ASK_FOR_PAYMENT,
      description:
        'Draft ONE email that asks a customer to pay ONE invoice, for the user to approve. This does NOT send it: nothing goes out before they approve. ' +
        'Only when the person wants the customer to be reminded or asked, never for a question about what is owed or when they were asked. ' +
        'Give invoice_number when the person named the invoice, otherwise the customer: the app finds the invoice, what is open on it and the address, or says what to ask, so never look them up first. ' +
        'The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          invoice_number: { type: 'string', description: 'The number of the invoice as the person wrote it' },
          invoice_id: { type: 'string', description: 'The id, when an earlier answer of this tool gave it' },
          customer: { type: 'string', description: 'The name of the customer as the person wrote it' },
          amount: { type: 'number', description: 'Only when the person wants to ask for a part. Leave it out for all that is open' },
          message: { type: 'string', maxLength: MOST_LETTERS, description: 'Only words that the person wants in the email. Leave it out when they gave none. No links' },
          recipient: { type: 'string', description: 'Only an email address that the person typed in this chat. Leave it out otherwise: the address of the customer is used' },
        },
        required: [],
      },
      requiredPermission: RIGHT,
      featureFlag: 'sales',
      requiredModule: 'accounting',
      available: this.available,
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draft(ctx, input),
    });

    this.executor.registerRunner({
      name: ASK_FOR_PAYMENT,
      run: async (user, payload, task, step) => {
        const shown = payload as AskPayload;
        try {
          const companyId = requireCompanyId(user);
          // The plan is asked on the route of the page, which a draft does not pass through.
          await this.subscriptions.assertFeature(companyId, FEATURE);
          const request = await validateAsDto(PaymentRequestDto, { invoiceId: shown.invoiceId, amount: shown.amount, message: shown.message, recipient: shown.isTyped ? shown.recipient : undefined });
          const made = await this.collections.requestPayment(user, companyId, request, `agent-task-${task.id}-${step.order}`, { open: shown.open, recipient: shown.recipient, lastRequestId: shown.lastRequestId });
          return { ...made, currency: shown.currency };
        } catch (err) {
          if (nothingWasSent(err)) throw new PreCommitTaskStepError(err.message);
          throw err;
        }
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Asking for the payment returned an unexpected result');
      },
      describe: (result) => {
        const r = result as { amount: string; currency?: string; invoiceNumber: string; customerName: string; recipient: string };
        return `✅ The email that asks ${r.customerName} to pay ${amountText(r.amount, r.currency)} on ${r.invoiceNumber} is on its way to ${r.recipient}.`;
      },
    });
  }

  private async draft(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Asking for a payment can only be drafted in a chat conversation');
    await this.subscriptions.assertFeature(ctx.companyId, FEATURE);
    const message = text(input.message, 5_000)?.replace(/\s+/g, ' ');
    if (message && message.length > MOST_LETTERS) return { clarify: `The message is too long for this email: at most ${MOST_LETTERS} letters. Ask the person for a shorter one.` };
    if (message && LINK.test(message)) return { clarify: 'A link cannot be sent from this chat. Ask the person for the message without it.' };

    // A shop where the person's role is smaller than this needs is left out, as on the page.
    const user: RequestUser = { ...ctx.user, routePermissions: { all: [RIGHT], any: [] } };
    const meant = await this.owed.meant(user, 'customer', { id: text(input.invoice_id, 60), number: text(input.invoice_number, 60), party: text(input.customer) });
    if ('clarify' in meant) return meant;
    const { bill } = meant;
    if (bill.status === 'DRAFT' || bill.status === 'VOID') return { clarify: `Invoice ${bill.number} is ${bill.status === 'DRAFT' ? 'not issued yet' : 'void'}, so there is nothing to ask for. Tell the person that.` };
    if (bill.open.lte(0)) return { clarify: `Nothing is open on invoice ${bill.number}, so there is nothing to ask for. Tell the person that.` };
    await this.modules.assertEnabled(ctx.companyId, bill.shopId, 'accounting');
    const part = this.partOf(bill, input.amount);
    if (part && 'clarify' in part) return part;

    const address = await this.addressFor(ctx, bill, text(input.recipient, 320));
    if ('clarify' in address) return address;
    const { recipient, isTyped, customerName, own } = address;
    const refused = await this.collections.mayNotAsk(ctx.companyId, { id: bill.partyId, name: customerName }, recipient);
    if (refused) return { clarify: `${refused} So no email can be drafted. Tell the person that.` };

    const [last] = await this.collections.requests(ctx.companyId, { invoiceId: bill.id });
    const payload: AskPayload = {
      invoiceId: bill.id,
      shopId: bill.shopId,
      invoiceNumber: bill.number,
      customerName,
      currency: bill.currency,
      open: bill.open.toFixed(2),
      ...(part ? { amount: part.amount.toNumber() } : {}),
      recipient,
      isTyped,
      lastRequestId: last?.id ?? null,
      ...(message ? { message } : {}),
    };
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: ASK_FOR_PAYMENT,
      payload,
      summary: [
        '✉️ *Ask a customer to pay*',
        // The email greets the customer on file, also on a bill that names a walk-in buyer.
        `Customer: ${customerName}${bill.party && bill.party !== customerName ? ` (the bill names ${bill.party})` : ''}`,
        `Invoice: ${bill.number}`,
        ...(bill.shop ? [`Shop: ${bill.shop}`] : []),
        `Still owed: ${amountText(bill.open, bill.currency)}`,
        ...(part ? [`The email asks for: ${amountText(part.amount, bill.currency)}`] : []),
        dueText(bill.dueDate),
        // What stands in a chat may have been passed on from somebody else.
        `Goes to: ${recipient}${isTyped ? ` (from this chat; ${own ? `the address on the customer is ${own}` : 'the customer has none on file'})` : ''}`,
        // In one line: the app leaves out lines that say how to reply, and every word that goes out has to be seen.
        ...(message ? [`Message: “${message}”`] : []),
        last ? `Asked last on ${dayText(businessDate(last.sentAt))}, for ${amountText(last.amount, bill.currency)}.` : 'No payment request was sent for it before.',
        '',
        'Approving sends this one email to the customer straight away. It has no link to pay.',
        'Reply *approve* to send it, or *cancel* to leave it.',
      ].join('\n'),
      steps: [ASK_FOR_PAYMENT],
    });
    return { task_number: task.taskNumber, status: task.status, summary: task.summary, note: 'Draft created. Nothing was sent: the user must approve it first, or cancel it.' };
  }

  /** The part that is asked for; null for all that is open. */
  private partOf(bill: OwedBill, raw: unknown): { amount: Prisma.Decimal } | { clarify: string } | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const said = saidNumber(raw);
    const amount = said === null ? null : new Prisma.Decimal(said).toDecimalPlaces(2);
    if (!amount || amount.lte(0)) return { clarify: 'The amount must be a number above zero. Ask the person for it.' };
    if (amount.gt(bill.open)) return { clarify: `Only ${amountText(bill.open, bill.currency)} is open on ${bill.number}, which is less than ${amountText(amount, bill.currency)}. Ask the person to check the amount.` };
    return amount.eq(bill.open) ? null : { amount };
  }

  /** The customer's own address, or one that the person typed here. An address that only the model names is never used. */
  private async addressFor(ctx: AgentToolContext, bill: OwedBill, wanted: string | undefined): Promise<{ recipient: string; isTyped: boolean; customerName: string; own: string | null } | { clarify: string }> {
    const customer = await this.prisma.customer.findUnique({ where: { id: bill.partyId }, select: { customerName: true, email: true } });
    const customerName = oneLine(customer?.customerName ?? bill.party ?? 'The customer');
    const own = oneLine(customer?.email ?? '') || null;
    if (wanted && wanted.toLowerCase() !== own?.toLowerCase()) {
      if (!isEmail(wanted)) return { clarify: `"${wanted}" is not an email address. Ask the person for it.` };
      if (!typedInChat(ctx.said, wanted)) return { clarify: `The person did not write ${wanted} in this chat, so nothing can be sent there. ${own ? 'Leave recipient out: the address of the customer is used.' : `${customerName} has no email address. Ask the person for it.`}` };
      return { recipient: wanted, isTyped: true, customerName, own };
    }
    if (!own) return { clarify: `${customerName} has no email address. Ask the person to tell you one, or to add it to the customer.` };
    if (!isEmail(own)) return { clarify: `What is kept as the email address of ${customerName} is not one: "${own.slice(0, 60)}". Ask the person to tell you the right one, or to correct it on the customer.` };
    return { recipient: own, isTyped: false, customerName, own };
  }
}

function dueText(dueDate: Date | null): string {
  if (!dueDate) return 'Due: no date set';
  const late = Math.round((Date.parse(`${businessToday()}T00:00:00Z`) - dueDate.getTime()) / DAY_MS);
  return `Due: ${dayText(dueDate)}${late > 0 ? `, ${late} day${late === 1 ? '' : 's'} late` : late === 0 ? ', today' : ''}`;
}

/**
 * A refusal comes before the mail goes, or says that the mail could not be sent. One that is still being sent, and anything else, leaves
 * open whether it went.
 */
function nothingWasSent(err: unknown): err is HttpException | ToolRefusal {
  if (err instanceof ToolRefusal) return true;
  return err instanceof HttpException && err.getStatus() < 500 && (err.getResponse() as { code?: string }).code !== 'SAVE_IN_PROGRESS';
}
