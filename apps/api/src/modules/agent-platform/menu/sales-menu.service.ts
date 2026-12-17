import { Injectable, NotFoundException } from '@nestjs/common';
import { DeliveryNoteStatus, InvoiceStatus, SalesOrderStatus, type UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { DocumentPdfService } from '@/common/pdf/document-pdf.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { PrismaService } from '@/prisma/prisma.service';
import { InvoiceWriteToolsService } from '../ai/tools/write/invoice-write-tools.service';
import { PurchaseWriteToolsService } from '../ai/tools/write/purchase-write-tools.service';
import { SalesWriteToolsService } from '../ai/tools/write/sales-write-tools.service';
import { businessToday } from '../ai/tools/business-date';
import type { ListRow, OutboundReply } from '../channels/channel-adapter.interface';
import { approvalReply } from '../flows/flow-form';
import { DocumentFinderService } from './document-finder.service';
import { numberEndings, numberRank } from './document-request';
import { BACK_ROW, confirmOrderId, confirmPurchaseId, invoiceOrderId, paymentStatusId } from './menu-definition';

/** Who is asking, and what the assistant would let them use (the same sets the menu looks up once per tap). */
export type SalesViewer = { link: UserChannelLink; user: RequestUser; tools: Set<string>; conversationId?: string };

/** A list holds 10 rows: nine and the way back. */
const LIST_ROWS = 9;

const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

type OrderRow = { id: string; soNumber: string; totalValue: unknown; orderDate: Date | null; customer: { customerName: string } | null };

type PaymentView = { receiptNumber: string; receiptDate: Date; amount: unknown; method: string | null; reference: string | null; reversedAt: Date | null };
type InvoiceView = { id: string; invoiceNumber: string; status: string; kind?: string; totalValue: unknown; paidValue: unknown; creditedValue: unknown; dueDate: Date | null; invoiceDate: Date | null; customer?: { customerName?: string | null } | null; payments?: PaymentView[] };

const STATUS_WORD: Record<string, string> = { DRAFT: 'Not issued yet', ISSUED: 'Unpaid', PARTIALLY_PAID: 'Partly paid', PAID: 'Paid in full', VOID: 'Void' };

/**
 * The sales steps that follow a sales order, from the menu and from typed requests: confirming a draft order, invoicing a confirmed one,
 * and reading an invoice's payment status. Each one draws on what already exists: the same drafts the assistant makes (so the same
 * Approve, the same permission re-check, the same idempotent execution), and the invoice service's own read. Payments are only
 * read here, never recorded. Every record is found in the shops the person may act in, and the services read it again as that person.
 */
@Injectable()
export class SalesMenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly finder: DocumentFinderService,
    private readonly pdfs: DocumentPdfService,
    private readonly modules: ModuleAccessService,
    private readonly invoiceTools: InvoiceWriteToolsService,
    private readonly salesTools: SalesWriteToolsService,
    private readonly purchaseTools: PurchaseWriteToolsService,
  ) {}

  // ── Invoice a sales order ──────────────────────────────────────────────

  /** Confirmed orders with nothing invoiced yet, as the chat lists them: one (the only, or the one named) is drafted at once, several are listed to pick from. */
  async invoiceOrders(who: SalesViewer, number?: string): Promise<OutboundReply> {
    const denied = await this.mayInvoice(who);
    if (denied) return { body: denied };
    const orders = await this.invoiceable(who.user, { number });
    if (orders.length === 0) {
      return { body: number ? `I couldn’t find a confirmed sales order ${number} that is ready to invoice. An order must be confirmed, and not invoiced already.` : 'No confirmed sales order is waiting to be invoiced. Confirm an order first, or type *create an invoice* to make one for a customer directly.' };
    }
    if (orders.length === 1) return this.draftInvoice(who, orders[0]!.id);
    return this.list(orders, 'sales order', 'ready to invoice', invoiceOrderId, 'Which order should I invoice?');
  }

  /** The invoice draft for one order, as this person. The order must be one the list would have offered: confirmed, not invoiced, in their shops. */
  async draftInvoice(who: SalesViewer, orderId: string): Promise<OutboundReply> {
    const denied = await this.mayInvoice(who);
    if (denied) return { body: denied };
    if (!who.conversationId) return { body: 'I can’t do that here. Type *invoice SO* and its number in the chat.' };
    const order = (await this.invoiceable(who.user, { id: orderId })).find((o) => o.id === orderId);
    if (!order) return { body: 'That sales order is not ready to invoice any more: it may have been invoiced, cancelled, or delivered on delivery notes (invoice those one by one in the app).' };
    return this.approval(await this.invoiceTools.draftInvoiceFromForm(this.context(who), { sales_order_id: order.id }));
  }

  private async mayInvoice(who: SalesViewer): Promise<string | null> {
    if (!who.tools.has('create_invoice') || !(await this.moduleOn(who, 'invoices'))) return 'Your account may not create invoices. Ask your administrator if you need access.';
    return null;
  }

  /** Orders the invoice service would accept: confirmed (or fulfilled, closed), no live invoice, no posted delivery note. It re-checks all of this when the invoice is made. */
  private async invoiceable(user: RequestUser, options: { id?: string; number?: string }): Promise<OrderRow[]> {
    const shops = accessibleShopIds(user);
    if (shops.length === 0) return [];
    const rows = await this.prisma.salesOrderHeader.findMany({
      where: {
        shopId: { in: shops },
        ...(options.id ? { id: options.id } : {}),
        status: { in: [SalesOrderStatus.CONFIRMED, SalesOrderStatus.FULFILLED, SalesOrderStatus.CLOSED] },
        invoices: { none: { status: { not: InvoiceStatus.VOID } } },
        deliveryNotes: { none: { status: DeliveryNoteStatus.POSTED } },
        ...(options.number ? { OR: [{ soNumber: { contains: options.number, mode: 'insensitive' } }, ...numberEndings(options.number).map((ending) => ({ soNumber: { endsWith: ending, mode: 'insensitive' as const } }))] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: options.number ? 100 : 10,
      select: { id: true, soNumber: true, totalValue: true, orderDate: true, customer: { select: { customerName: true } } },
    });
    return options.number ? this.bestNumbered(rows, options.number) : rows;
  }

  // ── Confirm a sales order ──────────────────────────────────────────────

  /** Draft sales orders (matching a typed number, when there is one), as the chat lists them: one is drafted at once, several are listed to pick from. */
  async confirmOrders(who: SalesViewer, number?: string): Promise<OutboundReply> {
    const denied = this.mayConfirm(who);
    if (denied) return { body: denied };
    const orders = await this.drafts(who.user, { number });
    if (orders.length === 0) return { body: number ? `I couldn’t find a draft sales order ${number}. Only a draft can be confirmed.` : 'No sales order is waiting to be confirmed.' };
    if (orders.length === 1) return this.draftConfirm(who, orders[0]!.id);
    return this.list(orders, 'draft sales order', 'to confirm', confirmOrderId, 'Which order should I confirm?');
  }

  async draftConfirm(who: SalesViewer, orderId: string): Promise<OutboundReply> {
    const denied = this.mayConfirm(who);
    if (denied) return { body: denied };
    if (!who.conversationId) return { body: 'I can’t do that here. Type *confirm SO* and its number in the chat.' };
    const order = (await this.drafts(who.user, { id: orderId })).find((o) => o.id === orderId);
    if (!order) return { body: 'That sales order is not a draft any more, so there is nothing to confirm.' };
    return this.approval(await this.salesTools.draftConfirmSalesOrder(this.context(who), { so_id: order.id }));
  }

  private mayConfirm(who: SalesViewer): string | null {
    return who.tools.has('confirm_sales_order') ? null : 'Your account may not confirm sales orders. Ask your administrator if you need access.';
  }

  private async drafts(user: RequestUser, options: { id?: string; number?: string }): Promise<OrderRow[]> {
    const shops = accessibleShopIds(user);
    if (shops.length === 0) return [];
    const rows = await this.prisma.salesOrderHeader.findMany({
      where: {
        shopId: { in: shops },
        ...(options.id ? { id: options.id } : {}),
        status: SalesOrderStatus.DRAFT,
        ...(options.number ? { OR: [{ soNumber: { contains: options.number, mode: 'insensitive' } }, ...numberEndings(options.number).map((ending) => ({ soNumber: { endsWith: ending, mode: 'insensitive' as const } }))] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: options.number ? 100 : 10,
      select: { id: true, soNumber: true, totalValue: true, orderDate: true, customer: { select: { customerName: true } } },
    });
    return options.number ? this.bestNumbered(rows, options.number) : rows;
  }

  // ── Confirm a purchase order ───────────────────────────────────────────

  /**
   * Draft purchase orders (matching a typed number, when there is one): one is drafted for confirmation at once, several are listed to
   * pick from. `intro` leads the reply, for when this is the way forward from "nothing to receive".
   */
  async confirmPurchaseOrders(who: SalesViewer, number?: string, intro = ''): Promise<OutboundReply> {
    const denied = this.mayConfirmPurchase(who);
    if (denied) return { body: denied };
    const orders = await this.draftPurchases(who.user, { number });
    if (orders.length === 0) {
      if (intro) return { body: 'No purchase order is waiting for goods yet. Make one first: Menu, Purchase Orders, Create a PO.' };
      return { body: number ? `I couldn’t find a draft purchase order ${number}. Only a draft can be confirmed.` : 'No purchase order is waiting to be confirmed.' };
    }
    if (orders.length === 1) return this.withIntro(await this.draftConfirmPurchase(who, orders[0]!.id), intro);
    const list = this.list(orders, 'draft purchase order', 'to confirm', confirmPurchaseId, 'Which order should I confirm?');
    return this.withIntro(list, intro, 'Which order should I confirm?');
  }

  async draftConfirmPurchase(who: SalesViewer, orderId: string): Promise<OutboundReply> {
    const denied = this.mayConfirmPurchase(who);
    if (denied) return { body: denied };
    if (!who.conversationId) return { body: 'I can’t do that here. Type *confirm PO* and its number in the chat.' };
    const order = (await this.draftPurchases(who.user, { id: orderId })).find((o) => o.id === orderId);
    if (!order) return { body: 'That purchase order is not a draft any more, so there is nothing to confirm.' };
    return this.approval(await this.purchaseTools.draftConfirmPurchaseOrder(this.context(who), { po_id: order.id }));
  }

  private mayConfirmPurchase(who: SalesViewer): string | null {
    return who.tools.has('confirm_purchase_order') ? null : 'Your account may not confirm purchase orders. Ask your administrator if you need access.';
  }

  /** What leads a reply, so a person who asked for one thing is told why they are being shown another. */
  private withIntro(reply: OutboundReply, intro: string, listBody?: string): OutboundReply {
    if (!intro) return reply;
    return { ...reply, body: `${intro}\n\n${reply.list ? (listBody ?? reply.body) : reply.body}` };
  }

  private async draftPurchases(user: RequestUser, options: { id?: string; number?: string }): Promise<OrderRow[]> {
    const shops = accessibleShopIds(user);
    if (shops.length === 0) return [];
    const rows = await this.prisma.purchaseOrderHeader.findMany({
      where: {
        shopId: { in: shops },
        ...(options.id ? { id: options.id } : {}),
        status: 'DRAFT',
        ...(options.number ? { OR: [{ poNumber: { contains: options.number, mode: 'insensitive' } }, ...numberEndings(options.number).map((ending) => ({ poNumber: { endsWith: ending, mode: 'insensitive' as const } }))] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: options.number ? 100 : 10,
      select: { id: true, poNumber: true, totalValue: true, poDate: true, supplier: true },
    });
    const orders = rows.map((r) => ({ id: r.id, soNumber: r.poNumber, totalValue: r.totalValue, orderDate: r.poDate, customer: { customerName: r.supplier } }));
    return options.number ? this.bestNumbered(orders, options.number) : orders;
  }

  // ── Payment status (read only) ─────────────────────────────────────────

  /** "payment status of invoice 42": the invoice found by number among the person's shops; several are listed to pick from. */
  async paymentStatusByNumber(who: SalesViewer, number: string): Promise<OutboundReply> {
    if (!(await this.mayReadInvoices(who))) return { body: 'Your account may not open invoices. Ask your administrator if you need access.' };
    const found = await this.finder.find(who.user, { kind: 'invoice', number, latest: false, outstanding: false }, LIST_ROWS);
    if (found.items.length === 0) return { body: `I couldn’t find invoice ${number}.` };
    if (found.items.length === 1) return this.statusOf(who, found.items[0]!.id);
    const rows: ListRow[] = found.items.map((d) => ({ id: paymentStatusId(d.id), title: d.number.slice(0, 24), description: [d.party, d.total !== null ? rupees(d.total) : null].filter(Boolean).join(' · ').slice(0, 72) }));
    return { body: `${plural(found.total, 'invoice')} match “${number}”. Pick one to see its payments.`, list: { buttonText: 'Pick one', rows: [...rows, { ...BACK_ROW }], sectionTitle: 'Invoices', prompt: 'Which invoice?' } };
  }

  /** One invoice's payment status, read as this person: what it was for, what has been paid and credited, what is due and when, and the payments. */
  async statusOf(who: SalesViewer, invoiceId: string): Promise<OutboundReply> {
    if (!(await this.mayReadInvoices(who))) return { body: 'Your account may not open invoices. Ask your administrator if you need access.' };
    let invoice: InvoiceView;
    try {
      invoice = (await this.invoices.get(who.user, invoiceId)) as unknown as InvoiceView;
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that invoice any more.' };
      throw err;
    }
    return { body: this.statusText(invoice, businessToday()) };
  }

  /** The status as text. Reversed receipts count for nothing and are not listed as payments. */
  statusText(invoice: InvoiceView, today: string): string {
    const total = num(invoice.totalValue);
    const paid = num(invoice.paidValue);
    const credited = num(invoice.creditedValue);
    const due = Math.max(0, total - paid - credited);
    const status = invoice.status;
    const out = [`🧾 *${invoice.invoiceNumber}*${invoice.customer?.customerName ? ` · ${invoice.customer.customerName}` : ''}`, `Status: ${STATUS_WORD[status] ?? status}`];
    const money = [`Total ${rupees(total)}`, `Paid ${rupees(paid)}`, ...(credited > 0 ? [`Credited ${rupees(credited)}`] : []), `Due ${rupees(due)}`];
    out.push(money.join(' · '));
    if (invoice.dueDate && due > 0 && (status === 'ISSUED' || status === 'PARTIALLY_PAID')) {
      const dueDay = invoice.dueDate.toISOString().slice(0, 10);
      const late = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDay}T00:00:00Z`)) / 86_400_000);
      out.push(`Due date: ${day(invoice.dueDate)}${late > 0 ? ` (overdue by ${plural(late, 'day')})` : late === 0 ? ' (due today)' : ''}`);
    }
    const payments = (invoice.payments ?? []).filter((p) => !p.reversedAt).sort((a, b) => b.receiptDate.getTime() - a.receiptDate.getTime());
    if (payments.length === 0) out.push('', status === 'DRAFT' || status === 'VOID' ? 'No payments.' : 'No payment received yet.');
    else {
      out.push('', `Payments (${payments.length}):`);
      for (const p of payments.slice(0, 5)) out.push(`• ${day(p.receiptDate)} · ${rupees(num(p.amount))}${p.method ? ` · ${p.method}` : ''}${p.reference ? ` · ${p.reference}` : ''} · ${p.receiptNumber}`);
      if (payments.length > 5) out.push(`…and ${payments.length - 5} earlier.`);
    }
    return out.join('\n');
  }

  private async mayReadInvoices(who: SalesViewer): Promise<boolean> {
    return this.pdfs.canRead(who.user, 'invoice') && (await this.moduleOn(who, 'invoices'));
  }

  // ── Shared ─────────────────────────────────────────────────────────────

  private async moduleOn(who: SalesViewer, module: 'invoices' | 'sales'): Promise<boolean> {
    return Boolean(who.user.companyId) && (await this.modules.isEnabled(who.user.companyId!, who.user.shopId ?? null, module));
  }

  private context(who: SalesViewer) {
    return Object.freeze({ user: who.user, companyId: who.user.companyId ?? undefined, conversationId: who.conversationId, linkId: who.link.id });
  }

  /** A draft the tools made (with its Approve and Cancel), or the line saying why there is none. */
  private approval(drafted: unknown): OutboundReply {
    const out = drafted as { task_number?: number; summary?: string; clarify?: string };
    if (out.clarify) return { body: out.clarify };
    if (typeof out.task_number !== 'number' || !out.summary) return { body: 'I couldn’t prepare that. Please try again from the menu.' };
    return approvalReply(out.task_number, out.summary);
  }

  private list(orders: OrderRow[], noun: string, state: string, idOf: (id: string) => string, prompt: string): OutboundReply {
    const rows: ListRow[] = orders.slice(0, LIST_ROWS).map((o) => ({
      id: idOf(o.id),
      title: o.soNumber.slice(0, 24),
      description: [o.customer?.customerName, rupees(num(o.totalValue)), o.orderDate ? day(o.orderDate) : null].filter(Boolean).join(' · ').slice(0, 72),
    }));
    const more = orders.length > LIST_ROWS ? ' Showing the newest few: type its number for another.' : '';
    return { body: `${plural(orders.length, noun)} ${state}.${more}\n${prompt}`, list: { buttonText: 'Pick one', rows: [...rows, { ...BACK_ROW }], sectionTitle: 'Sales Orders', prompt } };
  }

  /** "42" means SO-00042, not SO-00142: the same number only (ignoring zeros and the prefix). A write must never start from a loose "contains" match. */
  private bestNumbered(rows: OrderRow[], typed: string): OrderRow[] {
    const ranked = rows.map((r) => ({ r, rank: numberRank(r.soNumber, typed) })).filter((x) => x.rank < 2);
    const best = Math.min(...ranked.map((x) => x.rank), 2);
    return ranked.filter((x) => x.rank === best).map((x) => x.r);
  }
}
