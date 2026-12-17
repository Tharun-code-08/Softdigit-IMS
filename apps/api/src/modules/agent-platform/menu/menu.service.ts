import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { RoleName, type UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { DocumentPdfService } from '@/common/pdf/document-pdf.service';
import type { RequestUser } from '@/common/types/request-user';
import type { ListRow, OutboundReply } from '../channels/channel-adapter.interface';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { LinkService } from '../link/link.service';
import { AiSettingsService } from '../settings/ai-settings.service';
import { GoodsReceiptWriteToolsService } from '../ai/tools/write/goods-receipt-write-tools.service';
import { StockTransferWriteToolsService } from '../ai/tools/write/stock-transfer-write-tools.service';
import { approvalReply, FlowFormRegistry } from '../flows/flow-form';
import { ReceiveGoodsFormService } from '../flows/receive-goods-form.service';
import { EditProductFormService } from '../flows/edit-product-form.service';
import { ProductsService } from '@/modules/products/products.service';
import { DocumentFinderService, documentCaption, rowDescription, type FoundDocument } from './document-finder.service';
import { KIND_LABEL, isFindableKind, parseDocumentRequest, type DocumentRequest, type FindableKind } from './document-request';
import { BACK_ROW, MENUS, MODULE_OF_KIND, editPickId, menuId, parseMenuId, pickId, receivePickId, rowId, type MenuKey, type MenuRow, type Need, type ParsedId } from './menu-definition';
import { parseEditProductRequest, type EditProductRequest } from './product-request';
import { parseActivityRequest } from './activity-request';
import { parseFillRequest } from './fill-request';
import { FillDraftFormService } from '../flows/fill-draft-form.service';
import { activityText } from '../insights/whatsapp-activity.format';
import { ACTIVITY_MAX_DAYS, WhatsAppActivityService } from '../insights/whatsapp-activity.service';
import { parseReceiveRequest, type ReceiveRequest } from './receive-request';
import { parseSalesRequest, type SalesRequest } from './sales-request';
import { SalesMenuService, type SalesViewer } from './sales-menu.service';

/** What the menu made of a message: a reply to send, text to carry on with as if it had been typed, or nothing (not ours). */
export type MenuOutcome = { reply: OutboundReply } | { rewrite: string } | null;

/** Who is asking, and what their account may use: looked up once per tap. */
type Viewer = { user: RequestUser; tools: Set<string> };

const INACTIVE = 'Your ERP account linked to this number is no longer active. Please contact your administrator.';
const NOTHING_HERE = 'There is nothing in this part that your account can use. Ask your administrator if you need access.';
const NO_ACCESS = (what: string) => `Your account may not open ${what}. Ask your administrator if you need access.`;

/** A list holds 10 rows: nine documents and the way back. */
const LIST_ROWS = 9;

const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/**
 * The WhatsApp menu and document retrieval, with no assistant call: a tapped menu row opens a submenu, runs a report,
 * or sends a document; a typed "send invoice 42" does the same. A person sees only the rows their account can use, and
 * a tapped row is checked again (a stale menu cannot give back what was taken away). Anything that is not clearly the
 * menu's returns null and goes on to the assistant as before.
 */
@Injectable()
export class MenuService {
  private readonly logger = new Logger(MenuService.name);

  constructor(
    private readonly links: LinkService,
    private readonly settings: AiSettingsService,
    private readonly registry: ToolRegistry,
    private readonly pdfs: DocumentPdfService,
    private readonly modules: ModuleAccessService,
    private readonly finder: DocumentFinderService,
    private readonly forms: FlowFormRegistry,
    private readonly editProductForm: EditProductFormService,
    private readonly products: ProductsService,
    private readonly receiveForm: ReceiveGoodsFormService,
    private readonly receipts: GoodsReceiptWriteToolsService,
    private readonly sales: SalesMenuService,
    private readonly transfers: StockTransferWriteToolsService,
    private readonly activity: WhatsAppActivityService,
    private readonly fill: FillDraftFormService,
  ) {}

  /** Whether the text is one of the menu's ids or a clear request for a document. No lookups. */
  static recognises(text: string): boolean {
    return parseMenuId(text) !== null || parseDocumentRequest(text) !== null || parseEditProductRequest(text) !== null || parseReceiveRequest(text) !== null || parseSalesRequest(text) !== null || parseActivityRequest(text) !== null || parseFillRequest(text) !== null;
  }

  /** `conversationId` is the chat the answer is for: a form opened from the menu finds its way back to it. */
  async handle(link: UserChannelLink, text: string, conversationId?: string): Promise<MenuOutcome> {
    const id = parseMenuId(text);
    const request = id ? null : parseDocumentRequest(text);
    const edit = id || request ? null : parseEditProductRequest(text);
    const receive = id || request || edit ? null : parseReceiveRequest(text);
    const salesAsk = id || request || edit || receive ? null : parseSalesRequest(text);
    const activityAsk = id || request || edit || receive || salesAsk ? null : parseActivityRequest(text);
    const fillAsk = id || request || edit || receive || salesAsk || activityAsk ? null : parseFillRequest(text);
    if (!id && !request && !edit && !receive && !salesAsk && !activityAsk && !fillAsk) return null;
    // "Fill in" opens a form for the draft waiting in this chat, so it needs the chat.
    if (fillAsk && !conversationId) return null;
    // A typed "edit product ..." is the menu's only when the edit form can be offered; otherwise the assistant takes it, as before.
    if (edit && (!conversationId || !this.editProductForm.isAvailable(link.companyId))) return null;
    // Likewise "receive PO 42": the menu's only when the receive form can be offered.
    if (receive && (!conversationId || !this.receiveForm.isAvailable(link.companyId))) return null;
    // "invoice SO 42" and "confirm SO 42" make a draft in this chat, so they need one; a payment status only reads.
    if (salesAsk && salesAsk.type !== 'payment-status' && !conversationId) return null;

    const viewer = await this.viewer(link);
    if (!viewer) return { reply: { body: INACTIVE } };
    try {
      if (edit) return await this.editProduct(link, viewer, edit, conversationId!);
      if (receive) return { reply: await this.receiveGoods(link, viewer, receive, conversationId!) };
      if (fillAsk) return { reply: await this.fill.openForPending(link, viewer.user, conversationId!, fillAsk.taskNumber) };
      if (activityAsk) return { reply: await this.whatsappActivity(viewer, activityAsk.days) };
      if (salesAsk) return { reply: await this.salesRequest(link, viewer, salesAsk, conversationId) };
      if (id?.type === 'confirm-po') return { reply: await this.sales.draftConfirmPurchase(this.salesViewer(link, viewer, conversationId), id.id) };
      if (id?.type === 'confirm') return { reply: await this.sales.draftConfirm(this.salesViewer(link, viewer, conversationId), id.id) };
      if (id?.type === 'invoice') return { reply: await this.sales.draftInvoice(this.salesViewer(link, viewer, conversationId), id.id) };
      if (id?.type === 'status') return { reply: await this.sales.statusOf(this.salesViewer(link, viewer, conversationId), id.id) };
      if (id?.type === 'receive') return { reply: await this.openReceive(link, viewer, id.id, conversationId) };
      if (id?.type === 'transfer') return { reply: await this.postTransfer(link, viewer, id.id, conversationId) };
      if (id?.type === 'post') return { reply: await this.postReceipt(link, viewer, id.id, conversationId) };
      if (id?.type === 'edit') return { reply: await this.openEdit(link, viewer, id.id, conversationId) };
      if (request) return { reply: await this.find(link, viewer, request) };
      if (id!.type === 'menu') return { reply: await this.open(link, viewer, id!.key) };
      if (id!.type === 'pick') return { reply: await this.pick(link, viewer, id!.kind, id!.id) };
      return await this.run(link, viewer, (id as Extract<ParsedId, { type: 'row' }>).row, conversationId);
    } catch (err) {
      this.logger.error(`Menu could not answer for link ${link.id}: ${err instanceof Error ? err.message : String(err)}`);
      return { reply: { body: '⚠️ Sorry, I could not do that right now. Please try again in a moment.' } };
    }
  }

  /** The main menu as a list message, with `body` above it (a greeting, or the help text). Null when the account cannot be found. */
  async mainMenu(link: UserChannelLink, body?: string): Promise<OutboundReply | null> {
    const viewer = await this.viewer(link);
    if (!viewer) return null;
    return this.open(link, viewer, 'main', body);
  }

  // ── Menus ──────────────────────────────────────────────────────────────

  private async open(link: UserChannelLink, viewer: Viewer, key: MenuKey, body?: string): Promise<OutboundReply> {
    const menu = MENUS[key];
    const rows: ListRow[] = [];
    for (const row of menu.rows) {
      if (!(await this.shows(link, viewer, row))) continue;
      rows.push({ id: row.action.type === 'menu' ? menuId(row.action.key) : rowId(key, row.key), title: row.title, description: row.description });
    }
    if (rows.length === 0) return { body: NOTHING_HERE, ...(key !== 'main' ? { list: { buttonText: 'Main menu', rows: [BACK_ROW] } } : {}) };
    // A list holds 10 rows in all: the way back takes one.
    const withBack = key === 'main' ? rows.slice(0, 10) : [...rows.slice(0, LIST_ROWS), { ...BACK_ROW }];
    return { body: body ?? menu.body, list: { buttonText: menu.button, rows: withBack, sectionTitle: menu.title, prompt: menu.body } };
  }

  /** A main-menu row is shown when something inside it is; any other row when the account has what it needs. */
  private async shows(link: UserChannelLink, viewer: Viewer, row: MenuRow): Promise<boolean> {
    if (row.action.type === 'menu') {
      for (const inner of MENUS[row.action.key].rows) if (await this.shows(link, viewer, inner)) return true;
      return false;
    }
    return this.allowed(link, viewer, row.needs);
  }

  private async allowed(link: UserChannelLink, viewer: Viewer, needs?: Need): Promise<boolean> {
    if (!needs) return true;
    if (needs.tool && !viewer.tools.has(needs.tool)) return false;
    if (needs.permission && !this.holds(viewer.user, needs.permission)) return false;
    if (needs.read) {
      // One kind, or any of several.
      const kinds = typeof needs.read === 'string' ? [needs.read] : needs.read;
      let any = false;
      for (const kind of kinds) {
        if (await this.mayRead(link, viewer, kind)) {
          any = true;
          break;
        }
      }
      if (!any) return false;
    }
    return true;
  }

  private holds(user: RequestUser, permission: string): boolean {
    return user.role === RoleName.OWNER || user.role === RoleName.ADMIN || user.permissions.includes(permission);
  }

  /** The person may read this kind, and its module is switched on for their workspace. */
  private async mayRead(link: UserChannelLink, viewer: Viewer, kind: FindableKind): Promise<boolean> {
    if (!this.pdfs.canRead(viewer.user, kind)) return false;
    try {
      return await this.modules.isEnabled(link.companyId, viewer.user.shopId ?? null, MODULE_OF_KIND[kind]);
    } catch (err) {
      this.logger.warn(`Could not read the module switch for ${kind}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  // ── Running a row ──────────────────────────────────────────────────────

  private async run(link: UserChannelLink, viewer: Viewer, row: MenuRow, conversationId?: string): Promise<MenuOutcome> {
    // The row may have been tapped from an old menu: what it needs is checked now.
    if (!(await this.shows(link, viewer, row))) return { reply: { body: NOTHING_HERE } };
    const action = row.action;
    switch (action.type) {
      case 'menu':
        return { reply: await this.open(link, viewer, action.key) };
      case 'say':
        return { rewrite: action.text };
      case 'tell':
        return { reply: { body: action.text, list: { buttonText: 'Back', rows: [{ ...BACK_ROW }], prompt: 'Type it, or go back to the menu.' } } };
      case 'form': {
        // The form when it can be offered; otherwise the assistant asks in chat, as it did before forms existed.
        const form = conversationId ? await this.forms.open(action.form, { link, user: viewer.user, conversationId }) : null;
        return form ? { reply: form } : { rewrite: action.fallback };
      }
      case 'receive':
        // The receive form when it can be offered; otherwise the assistant asks in chat, as it did before forms existed.
        if (!conversationId || !this.receiveForm.isAvailable(link.companyId) || !(await this.receiveForm.mayReceive(viewer.user))) return { rewrite: action.fallback };
        return { reply: await this.receiveGoods(link, viewer, {}, conversationId) };
      case 'sales': {
        if (!conversationId) return { reply: { body: 'I can’t do that here. Type *invoice SO* or *confirm SO* and its number in the chat.' } };
        const who = this.salesViewer(link, viewer, conversationId);
        return { reply: action.step === 'confirm' ? await this.sales.confirmOrders(who) : await this.sales.invoiceOrders(who) };
      }
      case 'find':
        return { reply: await this.find(link, viewer, { kind: action.kind, latest: action.mode === 'last', outstanding: action.mode === 'outstanding' }) };
    }
  }

  // ── Editing a product ──────────────────────────────────────────────────

  /**
   * "edit product basmati rice": the person's own products are searched. One match (or one exact code or name) opens the form;
   * several are offered to pick from; none, or a form that cannot be offered, hands the sentence to the assistant.
   */
  private async editProduct(link: UserChannelLink, viewer: Viewer, request: EditProductRequest, conversationId: string): Promise<MenuOutcome> {
    if (!(await this.editProductForm.mayEdit(viewer.user))) return { reply: { body: 'Your account may not edit products. Ask your administrator if you need access.' } };
    const found = (await this.products.list(viewer.user, { search: request.query, limit: LIST_ROWS + 1 })).data as unknown as Array<{ id: string; description: string; productCode?: string | null; sellingPrice?: unknown; category?: string | null }>;
    if (found.length === 0) return null;
    const wanted = request.query.toLowerCase();
    const exact = found.filter((p) => p.productCode?.toLowerCase() === wanted || p.description.toLowerCase() === wanted);
    const only = found.length === 1 ? found[0] : exact.length === 1 ? exact[0] : undefined;
    if (only) return { reply: await this.openEdit(link, viewer, only.id, conversationId) };

    const rows: ListRow[] = found.slice(0, LIST_ROWS).map((p) => ({
      id: editPickId(p.id),
      title: p.productCode || p.description,
      description: [p.description, p.sellingPrice !== undefined && p.sellingPrice !== null ? rupees(Number(p.sellingPrice)) : null].filter(Boolean).join(' · '),
    }));
    const more = found.length > LIST_ROWS ? ' Showing the first few: type more of the name to narrow it down.' : '';
    return { reply: { body: `Several products match “${request.query}”.${more}\nPick the one to edit.`, list: { buttonText: 'Pick one', rows: [...rows, { ...BACK_ROW }], sectionTitle: 'Products', prompt: 'Which product?' } } };
  }

  /** The edit form for one product, as this person. A product they cannot see is said in a line by the form itself. */
  private async openEdit(link: UserChannelLink, viewer: Viewer, productId: string, conversationId?: string): Promise<OutboundReply> {
    if (!conversationId) return { body: 'I can’t open that form here. Type *edit product* and its name in the chat.' };
    const form = await this.editProductForm.open(link, viewer.user, conversationId, productId);
    return form ?? { body: 'I can’t open the edit form right now. You can tell me the change instead, for example *change the selling price of basmati rice to 470*.' };
  }

  // ── How the WhatsApp paths are doing ───────────────────────────────────

  /** "whatsapp activity": counts of what the forms and drafts did and what failed, for an administrator (the same permission as the AI settings). */
  private async whatsappActivity(viewer: Viewer, days?: number): Promise<OutboundReply> {
    if (!this.holds(viewer.user, 'api:manage') || !viewer.user.companyId) return { body: 'Only an administrator can see WhatsApp activity.' };
    const span = Math.min(Math.max(days ?? 7, 1), ACTIVITY_MAX_DAYS);
    return { body: activityText(await this.activity.summary(viewer.user.companyId, span)) };
  }

  // ── Posting a stock transfer ───────────────────────────────────────────

  /** "Post transfer" under a transfer saved as a draft: drafts the posting, approved like any other task. The transfer is read as this person. */
  private async postTransfer(link: UserChannelLink, viewer: Viewer, transferId: string, conversationId?: string): Promise<OutboundReply> {
    if (!conversationId) return { body: 'I can’t do that here. Type *post stock transfer* and its number in the chat.' };
    if (!viewer.tools.has('post_stock_transfer') || !(await this.modules.isEnabled(link.companyId, viewer.user.shopId ?? null, 'stock-transfers'))) return { body: 'Your account may not post stock transfers. Ask your administrator if you need access.' };
    try {
      const drafted = (await this.transfers.draftPostStockTransfer(Object.freeze({ user: viewer.user, companyId: viewer.user.companyId ?? undefined, conversationId, linkId: link.id }), { transfer_id: transferId })) as { task_number?: number; summary?: string; clarify?: string };
      if (drafted.clarify) return { body: drafted.clarify };
      if (typeof drafted.task_number !== 'number' || !drafted.summary) return { body: 'I couldn’t prepare that posting. Please try again from the menu.' };
      return approvalReply(drafted.task_number, drafted.summary);
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that stock transfer any more.' };
      throw err;
    }
  }

  // ── After a sales order ────────────────────────────────────────────────

  private salesViewer(link: UserChannelLink, viewer: Viewer, conversationId?: string): SalesViewer {
    return { link, user: viewer.user, tools: viewer.tools, conversationId };
  }

  private async salesRequest(link: UserChannelLink, viewer: Viewer, request: SalesRequest, conversationId?: string): Promise<OutboundReply> {
    const who = this.salesViewer(link, viewer, conversationId);
    switch (request.type) {
      case 'invoice-order':
        return this.sales.invoiceOrders(who, request.number);
      case 'confirm-order':
        return this.sales.confirmOrders(who, request.number);
      case 'confirm-po':
        return this.sales.confirmPurchaseOrders(who, request.number);
      case 'payment-status':
        return this.sales.paymentStatusByNumber(who, request.number);
    }
  }

  // ── Receiving goods ────────────────────────────────────────────────────

  /**
   * Purchase orders with goods still to receive, as this person sees them. One order (named, or the only one) opens the form at once;
   * several are listed to pick from; none says so.
   */
  private async receiveGoods(link: UserChannelLink, viewer: Viewer, request: ReceiveRequest, conversationId: string): Promise<OutboundReply> {
    if (!(await this.receiveForm.mayReceive(viewer.user))) return { body: 'Your account may not receive goods. Ask your administrator if you need access.' };
    const orders = await this.receiveForm.findReceivable(viewer.user, request.number);
    if (orders.length === 0) {
      if (request.number) return { body: `I couldn’t find a confirmed purchase order ${request.number} with goods left to receive.` };
      // Nothing to receive against: an order still waiting to be confirmed is the usual reason, and confirming it is one tap away.
      return this.sales.confirmPurchaseOrders(this.salesViewer(link, viewer, conversationId), undefined, 'No confirmed purchase order has goods left to receive. An order has to be confirmed before goods can be received against it.');
    }
    if (orders.length === 1) return this.openReceive(link, viewer, orders[0]!.id, conversationId);

    const rows: ListRow[] = orders.slice(0, LIST_ROWS).map((o) => ({
      id: receivePickId(o.id),
      title: o.poNumber.slice(0, 24),
      description: `${o.supplier} · ${plural(o.linesLeft, 'line')} left`.slice(0, 72),
    }));
    const more = orders.length > LIST_ROWS ? ' Showing the newest few: type *receive PO* and its number for another.' : '';
    return { body: `${plural(orders.length, 'purchase order')} with goods to receive.${more}\nPick the one the goods are for.`, list: { buttonText: 'Pick one', rows: [...rows, { ...BACK_ROW }], sectionTitle: 'Purchase Orders', prompt: 'Which order did the goods come against?' } };
  }

  /** The receive form for one order, as this person. The form service says in a line what is wrong with an order it cannot open. */
  private async openReceive(link: UserChannelLink, viewer: Viewer, poId: string, conversationId?: string): Promise<OutboundReply> {
    if (!conversationId) return { body: 'I can’t open that form here. Type *receive PO* and its number in the chat.' };
    const form = await this.receiveForm.open(link, viewer.user, conversationId, poId);
    return form ?? { body: 'I can’t open the receive form right now. You can tell me what arrived instead, for example *receive 10 bags of sugar against PO 42*.' };
  }

  /** "Post to stock" under a goods receipt: drafts the posting, which is approved like any other task. The receipt is read as this person. */
  private async postReceipt(link: UserChannelLink, viewer: Viewer, grId: string, conversationId?: string): Promise<OutboundReply> {
    if (!conversationId) return { body: 'I can’t do that here. Type *post goods receipt* and its number in the chat.' };
    if (!viewer.tools.has('post_goods_receipt') || !(await this.mayRead(link, viewer, 'goods-receipt'))) return { body: 'Your account may not post goods receipts. Ask your administrator if you need access.' };
    try {
      const drafted = (await this.receipts.draftPostGoodsReceipt(Object.freeze({ user: viewer.user, companyId: viewer.user.companyId ?? undefined, conversationId, linkId: link.id }), { gr_id: grId })) as { task_number?: number; summary?: string; clarify?: string };
      if (drafted.clarify) return { body: drafted.clarify };
      if (typeof drafted.task_number !== 'number' || !drafted.summary) return { body: 'I couldn’t prepare that posting. Please try again from the menu.' };
      return approvalReply(drafted.task_number, drafted.summary);
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that goods receipt any more.' };
      throw err;
    }
  }

  // ── Documents ──────────────────────────────────────────────────────────

  /** Finds what was asked for: one document is sent as a PDF, several are offered to pick from. */
  private async find(link: UserChannelLink, viewer: Viewer, request: DocumentRequest): Promise<OutboundReply> {
    const label = KIND_LABEL[request.kind].toLowerCase();
    if (!(await this.mayRead(link, viewer, request.kind))) return { body: NO_ACCESS(`${label}s`) };

    const found = await this.finder.find(viewer.user, request, request.latest ? 1 : LIST_ROWS);
    if (found.items.length === 0) return { body: `I couldn’t find ${this.described(request)}.` };

    // The newest one, or the one number asked for: sent straight away.
    if (request.latest || (request.number && found.items.length === 1)) return this.send(found.items[0]!);

    const rows: ListRow[] = found.items.map((d) => ({ id: pickId(d.kind, d.id), title: d.number, description: rowDescription(d, request.outstanding) }));
    const head = request.outstanding && found.dueTotal !== undefined ? `${plural(found.total, 'outstanding invoice')}, ${rupees(found.dueTotal)} due.` : `${plural(found.total, label)} found.`;
    const shown = found.total > found.items.length ? ` Showing the ${request.outstanding ? 'oldest' : 'latest'} ${found.items.length}.` : '';
    return { body: `${head}${shown}\nPick one and I’ll send it as a PDF.`, list: { buttonText: 'Pick one', rows: [...rows, { ...BACK_ROW }], sectionTitle: KIND_LABEL[request.kind], prompt: 'Which one do you need?' } };
  }

  /** A row picked from a list of documents: it must be in the person's shops, and is sent as a PDF. */
  private async pick(link: UserChannelLink, viewer: Viewer, kind: string, id: string): Promise<OutboundReply> {
    if (!isFindableKind(kind)) return { body: 'That document is no longer on the list. Open the menu and try again.' };
    if (!(await this.mayRead(link, viewer, kind))) return { body: NO_ACCESS(`${KIND_LABEL[kind].toLowerCase()}s`) };
    const document = await this.finder.byId(viewer.user, kind, id);
    return document ? this.send(document) : { body: 'I couldn’t find that document any more.' };
  }

  /** The reply that makes the outbox send the PDF: the file is made when it is sent, as this person. */
  private send(document: FoundDocument): OutboundReply {
    return { body: documentCaption(document), document: { kind: document.kind, id: document.id, filename: `${KIND_LABEL[document.kind]} ${document.number}.pdf` } };
  }

  /** What was looked for, in words: "invoice number 42 for Kumar", "any goods receipts". */
  private described(request: DocumentRequest): string {
    if (request.outstanding) return 'any outstanding invoices';
    const kind = KIND_LABEL[request.kind].toLowerCase();
    const bits = [request.number ? `number ${request.number}` : null, request.party ? `for ${request.party}` : null].filter(Boolean);
    return bits.length ? `${kind} ${bits.join(' ')}` : `any ${kind}s`;
  }

  // ── Who is asking ──────────────────────────────────────────────────────

  private async viewer(link: UserChannelLink): Promise<Viewer | null> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return null;
    const { featureFlags } = await this.settings.forCompany(link.companyId);
    return { user, tools: new Set(this.registry.listFor(user, featureFlags).map((t) => t.name)) };
  }
}
