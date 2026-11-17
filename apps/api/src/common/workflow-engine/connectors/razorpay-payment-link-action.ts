import { Prisma } from '@prisma/client';
import {
  cancelLink,
  createOrFindLink,
  isOpen,
  linkReference,
  MIN_LINK_PAISE,
  RAZORPAY_PAYMENT_LINK,
  RAZORPAY_PAYMENT_LINK_ACTION,
  type PaymentLink,
  type PaymentLinkInput,
} from '@/common/integrations/razorpay/razorpay-payment-links';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { razorpayAccount, razorpayCall, razorpayFailure, razorpayFinal, rupees, type RazorpayAccount, type RazorpayActionDeps } from './razorpay-actions';

/** What the link row keeps about the invoice's current link. Amounts are in paise. */
export type PaymentLinkDetail = { referenceId: string; generation: number; amount: number; status: string; shortUrl: string };
type Options = { notifySms?: boolean; notifyEmail?: boolean; expireDays?: number };
type Invoice = NonNullable<Awaited<ReturnType<RazorpayPaymentLinkSyncAction['invoice']>>>;
type LinkRow = { id: string; externalId: string; detail: Prisma.JsonValue };

const paise = (n: Prisma.Decimal | number | null | undefined) => Math.round(Number(n ?? 0) * 100);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A phone number Razorpay can text: digits, with an optional + and country code. */
const contactOf = (phone: string | null) => {
  const digits = (phone ?? '').replace(/[\s-]/g, '');
  return /^\+?\d{8,15}$/.test(digits) ? digits : undefined;
};

/**
 * Invoice payment links (#195): an issued, unpaid SoftdigitIMS invoice gets one Razorpay payment link
 * for its balance, in rupees, and the link follows the invoice after that.
 *
 * - Exactly once: the link's reference is the invoice's id, and Razorpay keeps a reference unique, so
 *   a create sent again (after a lost answer, or by two runs at once) finds the link the first made.
 * - The balance changes (a part payment recorded here): the open link is cancelled and the next one,
 *   for the new balance, made under the next reference. A link Razorpay says was paid meanwhile is
 *   never replaced, since that would ask the customer to pay twice; the payment comes in through the
 *   payment import.
 * - Paid in full or voided here: the open link is cancelled.
 * - The customer hears of it only when the sync asks Razorpay to text or email them, and only that
 *   contact detail is sent; the link's own page always shows the invoice number and amount.
 * - Not sent: drafts, invoices in another currency, balances under ₹1.
 */
export class RazorpayPaymentLinkSyncAction implements WorkflowAction {
  readonly type = RAZORPAY_PAYMENT_LINK_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Make a Razorpay payment link for the invoice's balance, then cancel or replace it as the invoice changes (an invoice sync, #195).",
    params: { connection: { type: 'string', description: 'Name of a Razorpay connection', required: true } },
  };

  constructor(
    private readonly deps: RazorpayActionDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The run's invoice, only if it is one of the company's. */
  invoice(ctx: ActionContext) {
    return this.deps.prisma.invoiceHeader.findFirst({
      where: { id: ctx.invoiceId, shop: { companyId: ctx.companyId } },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        currency: true,
        totalValue: true,
        paidValue: true,
        creditedValue: true,
        customer: { select: { customerName: true, email: true, phone: true } },
      },
    });
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.invoiceId) return razorpayFinal('no invoice to send');
    const account = await razorpayAccount(this.deps.connections, params?.connection);
    if ('failed' in account) return account.failed;
    const invoice = await this.invoice(ctx);
    if (!invoice) return razorpayFinal(`invoice ${ctx.invoiceId} is not one of this company's`);
    const number = invoice.invoiceNumber;
    const done = (note: string): ActionResult => ({ performed: true, detail: `razorpay: ${number}: ${note}` });
    if (invoice.status === 'DRAFT') return done('a draft; no link');

    // What the customer still owes: credit notes applied (returns) are owed no longer, as payments count it.
    const due = Math.max(0, paise(invoice.totalValue) - paise(invoice.paidValue) - paise(invoice.creditedValue));
    const closed = invoice.status === 'VOID' || due <= 0;
    const call = razorpayCall(this.deps, this.type, ctx);
    const where = { connectionId_entity_localId: { connectionId: account.id, entity: RAZORPAY_PAYMENT_LINK, localId: invoice.id } };
    try {
      const row = await this.deps.prisma.integrationLink.findUnique({ where, select: { id: true, externalId: true, detail: true } });

      if (!row) {
        if (invoice.status === 'VOID') return done('void; no link');
        if (due <= 0) return done('paid; no link');
        const unsendable = this.unsendable(invoice, due);
        if (unsendable) return done(unsendable);
        const { link, made } = await createOrFindLink(account.access, await this.linkInput(ctx, invoice, due, 1), call);
        await this.save(ctx, account, invoice.id, null, link, 1);
        return done(`${made ? 'made' : 'found'} payment link ${link.shortUrl} for ${rupees(link.amount)}`);
      }

      const detail = row.detail as PaymentLinkDetail;
      if (closed) {
        if (!isOpen(detail.status)) return done(`${invoice.status === 'VOID' ? 'void' : 'paid'}; its link is ${detail.status}`);
        const now = await cancelLink(account.access, row.externalId, call);
        await this.record(row, now, detail.generation);
        return done(now.status === 'cancelled' ? `cancelled link ${now.shortUrl} (invoice ${invoice.status === 'VOID' ? 'void' : 'paid'})` : `its link is ${now.status} in Razorpay`);
      }

      if (detail.amount === due && isOpen(detail.status)) return done(`link ${detail.shortUrl} is open for ${rupees(due)}`);
      if (!isOpen(detail.status) && detail.status !== 'expired') return done(`its link is ${detail.status}; no new link`);

      // The balance changed, or the link expired: replace it, unless it was paid meanwhile.
      if (isOpen(detail.status)) {
        const old = await cancelLink(account.access, row.externalId, call);
        await this.record(row, old, detail.generation);
        if (old.status !== 'cancelled' && old.status !== 'expired') {
          return done(`link ${old.shortUrl} is ${old.status} in Razorpay; not replaced, the payment comes in with the payment import`);
        }
      }
      const unsendable = this.unsendable(invoice, due);
      if (unsendable) return done(unsendable);
      const generation = detail.generation + 1;
      const { link } = await createOrFindLink(account.access, await this.linkInput(ctx, invoice, due, generation), call);
      await this.save(ctx, account, invoice.id, row, link, generation);
      return done(`replaced its link with ${link.shortUrl} for ${rupees(link.amount)}`);
    } catch (err) {
      return razorpayFailure(err);
    }
  }

  /** Why the invoice gets no link, when it gets none. */
  private unsendable(invoice: Invoice, due: number): string | null {
    if (invoice.currency && invoice.currency !== 'INR') return `in ${invoice.currency}; Razorpay links are made in INR only; no link`;
    if (due < MIN_LINK_PAISE) return `${rupees(due)} due, under Razorpay's ₹1; no link`;
    return null;
  }

  /** The sync's options as they are now, so a change applies to the next link made. */
  private async options(ctx: ActionContext): Promise<Options> {
    if (!ctx.syncId) return {};
    const sync = await this.deps.prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { options: true } });
    return (sync?.options ?? {}) as Options;
  }

  private async linkInput(ctx: ActionContext, invoice: Invoice, due: number, generation: number): Promise<PaymentLinkInput> {
    const options = await this.options(ctx);
    const notify = { sms: options.notifySms === true, email: options.notifyEmail === true };
    const email = notify.email && invoice.customer?.email && EMAIL.test(invoice.customer.email) ? invoice.customer.email : undefined;
    const contact = notify.sms ? contactOf(invoice.customer?.phone ?? null) : undefined;
    const name = invoice.customer?.customerName?.slice(0, 255);
    return {
      referenceId: linkReference(invoice.id, generation),
      amount: due,
      description: `Invoice ${invoice.invoiceNumber}`,
      customer: { ...(name ? { name } : {}), ...(email ? { email } : {}), ...(contact ? { contact } : {}) },
      notify: { sms: Boolean(contact), email: Boolean(email) },
      ...(options.expireDays ? { expireBy: Math.floor(this.now().getTime() / 1000) + options.expireDays * 86_400 } : {}),
      notes: { invoice_id: invoice.id, invoice_number: invoice.invoiceNumber },
    };
  }

  /** Keeps the invoice's current link. Two runs at once both found Razorpay's one link: the second only updates. */
  private async save(ctx: ActionContext, account: RazorpayAccount, invoiceId: string, row: LinkRow | null, link: PaymentLink, generation: number) {
    const detail = this.detailOf(link, generation);
    if (row) {
      await this.deps.prisma.integrationLink.update({ where: { id: row.id }, data: { externalId: link.id, detail } });
      return;
    }
    try {
      await this.deps.prisma.integrationLink.create({
        data: { companyId: ctx.companyId, connectionId: account.id, entity: RAZORPAY_PAYMENT_LINK, localId: invoiceId, externalId: link.id, detail },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
      await this.deps.prisma.integrationLink.updateMany({
        where: { connectionId: account.id, entity: RAZORPAY_PAYMENT_LINK, localId: invoiceId },
        data: { externalId: link.id, detail },
      });
    }
  }

  /** The link's status as Razorpay now gives it, on the row that holds it. */
  private record(row: LinkRow, link: PaymentLink, generation: number) {
    return this.deps.prisma.integrationLink.update({ where: { id: row.id }, data: { detail: this.detailOf(link, generation) } });
  }

  private detailOf(link: PaymentLink, generation: number): Prisma.InputJsonValue {
    const detail: PaymentLinkDetail = { referenceId: link.referenceId, generation, amount: link.amount, status: link.status, shortUrl: link.shortUrl };
    return detail as unknown as Prisma.InputJsonValue;
  }
}

