import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { holdsPermission } from '@/common/auth/permission-catalog';
import { getLink, isOpen, RAZORPAY_PAYMENT_LINK } from '@/common/integrations/razorpay/razorpay-payment-links';
import { PAYMENTS_PER_RUN, paymentsBetween, RAZORPAY_PAYMENT, RAZORPAY_PAYMENTS_ACTION } from '@/common/integrations/razorpay/razorpay-payments';
import { readableWindow } from '@/common/integrations/razorpay/razorpay-window';
import type { RequestUser } from '@/common/types/request-user';
import { invoiceOpenBalance } from '@/common/utils/invoice-balance';
import { razorpayAccount, razorpayCall, razorpayFailure, razorpayFinal, rupees, type RazorpayAccount, type RazorpayActionDeps } from '@/common/workflow-engine/connectors/razorpay-actions';
import type { PaymentLinkDetail } from '@/common/workflow-engine/connectors/razorpay-payment-link-action';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import type { PaymentsService } from '../../payments/payments.service';
import { refusalMessage, syncActingUser } from '../order-import';

/** A payment is read once it is this old, so one still being captured is read whole on a later run. */
export const SETTLE_SECONDS = 60;
/** Each run reads again this far behind its cursor: a payment captured a while after it was made is still found. */
export const LOOKBACK_SECONDS = 24 * 3600;
/** How far back a sync that starts from "all" reads on its first run. */
export const FIRST_RUN_SECONDS = 30 * 24 * 3600;
/** Payment links whose payments one run looks at; the rest wait for the next run. */
export const LINKS_PER_RUN = 100;

export type PaymentsImportDeps = RazorpayActionDeps & { readonly payments: Pick<PaymentsService, 'create'> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const paise = (n: Prisma.Decimal.Value) => Math.round(Number(n) * 100);
/** The payment's day in India, where a Razorpay (INR) payment is made: its receipt date. */
const indianDate = (unixSeconds: number) => new Date((unixSeconds + 5.5 * 3600) * 1000).toISOString().slice(0, 10);

/** Recording a receipt over the API needs one of these (payments.controller); so does a sync that records them. */
export const RECEIPT_PERMISSIONS = ['shop:write', 'billing:write'] as const;
export const mayRecordReceipts = (user: Pick<RequestUser, 'permissions'>) => RECEIPT_PERMISSIONS.some((p) => holdsPermission(user.permissions ?? [], p));

type Run = { recorded: string[]; skipped: string[]; unmatched: string[] };
/** A captured payment to record: its id, amount in paise, currency, and when it was made (Unix seconds). */
type Paid = { readonly id: string; readonly amount: number; readonly currency: string; readonly at: number };
type LinkDetail = PaymentLinkDetail & { recorded?: boolean };

/**
 * Payments in from Razorpay (#195): captured payments become payment receipts against their
 * invoices, each exactly once, booked to the "Razorpay" mode of payment (or the bank).
 *
 * - Payments through the payment links the invoice sync made are found on each open link, so they
 *   always match their invoice.
 * - Any other payment is recorded only when its notes name one of the company's invoices
 *   (notes.invoice_id, as a checkout integration can set it). Others are listed as unmatched in
 *   the run's detail, by id, for a person to record; nothing is guessed.
 * - Exactly once: each payment is recorded with the idempotency key razorpay-payment:{id} and
 *   linked to its receipt, so a retry, an overlapping window or two runs at once never record it
 *   twice.
 * - Never more than is owed: a payment over the invoice's open balance records the balance and
 *   says so; one for an invoice already settled, or voided, is not recorded and is reported.
 * - Receipts are made as the user who created the sync, who must still be allowed to record them
 *   (shop:write or billing:write).
 * - A payment that cannot be recorded is reported and the run goes on: one changed by another
 *   payment at the same moment is tried once more, and one refused for good (no bank account in
 *   the books, its key used for another payment) needs a person. A link's payments are looked at
 *   again until each is recorded; any other payment, on each run that reads it again.
 *
 * Each run reads payments from a day before its cursor (one captured late is still seen) up to a
 * minute ago, a stretch it can read whole (see readableWindow), then moves the cursor to its end;
 * a busier window is read on by the next run at once. Refunds are not imported.
 */
export class RazorpayPaymentsImportAction implements WorkflowAction {
  readonly type = RAZORPAY_PAYMENTS_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Record captured Razorpay payments as payment receipts against their invoices (a payment sync, #195).',
    params: { connection: { type: 'string', description: 'Name of a Razorpay connection', required: true } },
  };

  constructor(
    private readonly deps: PaymentsImportDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.syncId) return razorpayFinal('no sync to import for');
    const account = await razorpayAccount(this.deps.connections, params?.connection);
    if ('failed' in account) return account.failed;
    const { prisma } = this.deps;
    const sync = await prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { id: true, cursorAt: true, createdById: true } });
    if (!sync) return razorpayFinal('its sync no longer exists');
    const user = await syncActingUser(prisma, ctx.companyId, sync.createdById);
    if (!user) return razorpayFinal('the user who created the sync can no longer act for the company; create the sync again as an active user');
    if (!mayRecordReceipts(user)) return razorpayFinal('the user who created the sync may not record payments (shop:write or billing:write); create the sync again as a user who may');

    const call = razorpayCall(this.deps, this.type, ctx);
    const run: Run = { recorded: [], skipped: [], unmatched: [] };
    const to = Math.floor(this.now().getTime() / 1000) - SETTLE_SECONDS;
    try {
      // Payments through our own links: Razorpay lists them on the link.
      const rows = await prisma.integrationLink.findMany({
        where: {
          connectionId: account.id,
          entity: RAZORPAY_PAYMENT_LINK,
          OR: [
            { detail: { path: ['status'], equals: 'created' } },
            { detail: { path: ['status'], equals: 'partially_paid' } },
            { AND: [{ detail: { path: ['status'], equals: 'paid' } }, { NOT: { detail: { path: ['recorded'], equals: true } } }] },
          ],
        },
        orderBy: { updatedAt: 'asc' },
        take: LINKS_PER_RUN,
        select: { id: true, localId: true, externalId: true, detail: true },
      });
      for (const row of rows) {
        const link = await getLink(account.access, row.externalId, call);
        let all = true;
        for (const p of link.payments.filter((x) => x.status === 'captured')) {
          if (!(await this.record(ctx, user, account, run, { id: p.paymentId, amount: p.amount, currency: 'INR', at: p.createdAt }, row.localId, `link ${link.shortUrl}`))) all = false;
        }
        const detail = row.detail as LinkDetail;
        const next: LinkDetail = { ...detail, status: link.status, recorded: !isOpen(link.status) && all };
        // Only while the row still stands for this link: the invoice sync may have replaced it meanwhile
        // (a new link for a changed amount), and the new link's state is the invoice sync's to keep.
        await prisma.integrationLink.updateMany({ where: { id: row.id, externalId: row.externalId }, data: { detail: next as unknown as Prisma.InputJsonValue } });
      }

      // Any other payment: only one whose notes name the invoice.
      const window = await readableWindow(
        account.access,
        ['/payments'],
        sync.cursorAt
          ? { start: Math.floor(sync.cursorAt.getTime() / 1000), lookback: LOOKBACK_SECONDS, to, limit: PAYMENTS_PER_RUN }
          : { start: to - FIRST_RUN_SECONDS, lookback: 0, to, limit: PAYMENTS_PER_RUN },
        call,
      );
      const read = await paymentsBetween(account.access, window.from['/payments'], window.to, call);
      const captured = read.payments.filter((p) => p.status === 'captured');
      const links = captured.length
        ? await prisma.integrationLink.findMany({ where: { connectionId: account.id, entity: RAZORPAY_PAYMENT, externalId: { in: captured.map((p) => p.id) } }, select: { externalId: true } })
        : [];
      const known = new Set(links.map((l) => l.externalId));
      for (const p of captured) {
        if (known.has(p.id)) continue;
        const invoiceId = p.notes.invoice_id?.trim();
        if (!invoiceId) {
          run.unmatched.push(p.id);
          continue;
        }
        await this.record(ctx, user, account, run, { id: p.id, amount: p.amount, currency: p.currency, at: p.createdAt }, invoiceId, p.method);
      }
      await prisma.integrationSync.update({
        where: { id: sync.id },
        data: { cursorAt: new Date(window.cursor * 1000), cursorId: null, ...(window.more ? { nextRunAt: this.now() } : {}) },
      });
      return { performed: true, detail: `razorpay: ${this.summary(run)}` };
    } catch (err) {
      const failed = razorpayFailure(err);
      return { ...failed, detail: run.recorded.length ? `${failed.detail} (after ${this.summary(run)})` : failed.detail };
    }
  }

  /**
   * Records one captured payment against the invoice, once. True when it is recorded (now or
   * before), false when it is not and was reported. A database or server error is thrown, so the
   * run is retried with nothing moved on.
   */
  private async record(ctx: ActionContext, user: RequestUser, account: RazorpayAccount, run: Run, payment: Paid, invoiceRef: string, how: string): Promise<boolean> {
    const { prisma } = this.deps;
    const { id: paymentId, amount, currency } = payment;
    const known = await prisma.integrationLink.findUnique({
      where: { connectionId_entity_externalId: { connectionId: account.id, entity: RAZORPAY_PAYMENT, externalId: paymentId } },
      select: { id: true },
    });
    if (known) return true;
    const skip = (why: string) => {
      run.skipped.push(`${paymentId} (${why})`);
      return false;
    };
    if (!UUID.test(invoiceRef)) return skip(`its notes name invoice ${invoiceRef.slice(0, 40)}, not one of this company's`);

    let receipt: { id: string; receiptNumber: string } | undefined;
    let invoice: { invoiceNumber: string } | null = null;
    let recorded = 0;
    for (let attempt = 1; !receipt; attempt += 1) {
      const found = await prisma.invoiceHeader.findFirst({
        where: { id: invoiceRef, shop: { companyId: ctx.companyId } },
        select: { id: true, invoiceNumber: true, status: true, currency: true, totalValue: true, paidValue: true, creditedValue: true },
      });
      if (!found) return skip(`invoice ${invoiceRef} is not one of this company's`);
      invoice = found;
      if (currency !== 'INR' || (found.currency && found.currency !== 'INR')) return skip(`in ${currency}, for ${found.invoiceNumber} in ${found.currency}; record it by hand`);
      if (found.status === 'VOID') return skip(`${rupees(amount)} for ${found.invoiceNumber}, which is void; refund it or record it by hand`);
      const open = paise(invoiceOpenBalance(found));
      if (open <= 0) return skip(`${rupees(amount)} for ${found.invoiceNumber}, already settled; refund it or record it by hand`);
      recorded = Math.min(amount, open);
      try {
        receipt = (await this.deps.payments.create(user, {
          invoiceId: found.id,
          amount: recorded / 100,
          // The day the customer paid; a payment whose time Razorpay did not give is dated today.
          receiptDate: indianDate(payment.at > 0 ? payment.at : Math.floor(this.now().getTime() / 1000)),
          method: 'Razorpay',
          reference: paymentId,
          remarks: `Razorpay payment ${paymentId}${how ? ` (${how})` : ''}`.slice(0, 500),
          // Never recorded twice, even by two runs at once.
          idempotencyKey: `razorpay-payment:${paymentId}`,
        } as Parameters<PaymentsService['create']>[1])) as { id: string; receiptNumber: string };
      } catch (err) {
        // A server error may succeed later: the run is retried with nothing moved on.
        if (!(err instanceof HttpException) || err.getStatus() >= HttpStatus.INTERNAL_SERVER_ERROR) throw err;
        // Another payment changed the invoice at the same moment: read it again and try once more.
        if (err.getStatus() === HttpStatus.CONFLICT && attempt < 2) continue;
        // Refused by the payment rules (the plan, a validation), or a conflict that stays (no bank account
        // in the books to receive it, its key used for another payment): it needs a person.
        return skip(`not recorded on ${found.invoiceNumber}: ${refusalMessage(err)}`);
      }
    }
    if (!invoice) return false;
    try {
      await prisma.integrationLink.create({
        data: {
          companyId: ctx.companyId,
          connectionId: account.id,
          entity: RAZORPAY_PAYMENT,
          localId: receipt.id,
          externalId: paymentId,
          detail: { invoiceNumber: invoice.invoiceNumber, receiptNumber: receipt.receiptNumber, amount: recorded, paid: amount } as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      // Linked by a run at the same time: the idempotency key gave both the one receipt.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
    }
    run.recorded.push(`${paymentId} → ${receipt.receiptNumber} on ${invoice.invoiceNumber} (${rupees(recorded)}${recorded < amount ? `; ${rupees(amount - recorded)} over the balance not recorded` : ''})`);
    return true;
  }

  private summary(run: Run): string {
    return [
      run.recorded.length ? `recorded ${run.recorded.length} payment(s): ${run.recorded.join(', ')}` : 'no new payments',
      run.skipped.length ? `not recorded: ${run.skipped.join(', ')}` : '',
      run.unmatched.length ? `${run.unmatched.length} payment(s) name no invoice, record by hand: ${run.unmatched.slice(0, 20).join(', ')}${run.unmatched.length > 20 ? ', …' : ''}` : '',
    ]
      .filter(Boolean)
      .join('; ');
  }
}
