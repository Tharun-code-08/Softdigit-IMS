import { Injectable, Logger } from '@nestjs/common';
import type { Conversation, UserChannelLink, WhatsAppFlowSession } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { CatalogWriteToolsService } from '../ai/tools/write/catalog-write-tools.service';
import { ToolRegistry, type AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { LinkService } from '../link/link.service';
import { checkAddProductAnswer, type AddProductAnswer } from './add-product-answer';
import { AddProductFormService, type OfferContext } from './add-product-form.service';
import { ADD_PRODUCT_FLOW } from './add-product.flow';
import type { SessionProblem } from './flow-session.service';

const INACTIVE = 'Your ERP account linked to this number is no longer active. Please contact your administrator.';
const SOMETHING_WRONG = '⚠️ Sorry, I could not use that form just now. Please try again from the menu: Products, then Add a product.';

/** What to tell someone whose form could not be taken, or nothing: a repeat of an answer already taken is not worth a message. */
export const SESSION_PROBLEM_REPLY: Record<SessionProblem, string | null> = {
  unknown: 'I don’t recognise that form any more. Open the menu and start again: Products, then Add a product.',
  expired: 'That form was open for too long. Open the menu and start again: Products, then Add a product.',
  cancelled: 'You opened a newer form after that one, so I used the newer one. Please fill in that one.',
  // Already taken (a repeated delivery), or sent from a number it was not meant for: no reply, so neither can be used to probe.
  used: null,
  other_number: null,
};

/**
 * Takes a finished WhatsApp form and turns it into a draft the person approves in the chat. It trusts nothing in the answer:
 * every dropdown value is checked against what the form offered and, again, against the database as that person (their shops,
 * their storage locations, their permission, the module being on). The form never creates a product: it makes the same draft
 * the assistant makes, so numbering, stock, audit and limits stay on the one path that approving runs.
 */
@Injectable()
export class FlowAnswerService {
  private readonly logger = new Logger(FlowAnswerService.name);

  constructor(
    private readonly links: LinkService,
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly catalog: CatalogWriteToolsService,
    private readonly form: AddProductFormService,
  ) {}

  /** The reply to a form's answer. Never throws: a failure is answered in a line. */
  async handle(link: UserChannelLink, conversation: Conversation, session: WhatsAppFlowSession, answer: Record<string, unknown>): Promise<OutboundReply> {
    try {
      if (session.flowKey !== ADD_PRODUCT_FLOW) return { body: SOMETHING_WRONG };
      return await this.addProduct(link, conversation, session, answer);
    } catch (err) {
      this.logger.error(`Could not take a ${session.flowKey} form for link ${link.id}: ${err instanceof Error ? err.message : String(err)}`);
      return { body: SOMETHING_WRONG };
    }
  }

  private async addProduct(link: UserChannelLink, conversation: Conversation, session: WhatsAppFlowSession, raw: Record<string, unknown>): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: INACTIVE };

    // The permission and the module are checked now, not when the form was sent.
    if (ToolRegistry.missingPermission(user, this.registry.get('create_product'))) return { body: '⛔ Your account may not add products.' };
    if (!user.companyId || !(await this.modules.isEnabled(user.companyId, user.shopId ?? null, 'products'))) return { body: '⛔ Products are switched off for your workspace.' };

    const offered = (session.context ?? null) as OfferContext | null;
    const checked = checkAddProductAnswer(raw, offered);
    const problems: string[] = checked.ok ? [] : [...checked.problems];
    let prefill = checked.ok ? undefined : checked.prefill;

    let place: { warehouse: string; storageLocationId?: string; storageLabel?: string } | null = null;
    if (checked.ok) {
      const found = await this.place(user, checked.value);
      if (typeof found === 'string') {
        problems.push(found);
        prefill = { name: checked.value.name, category: checked.value.category, brand: checked.value.brand, unit: checked.value.unit, sellingPrice: checked.value.sellingPrice, purchasePrice: checked.value.purchasePrice, gstRate: checked.value.gstRate, hsnCode: checked.value.hsnCode, warehouseId: checked.value.warehouseId, openingStock: checked.value.openingStock };
      } else place = found;
    }
    if (problems.length > 0 || !checked.ok || !place) return this.again(link, user, conversation, problems, prefill);

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId, conversationId: conversation.id, linkId: link.id });
    const result = (await this.catalog.draftCreateProduct(ctx, this.draftInput(checked.value, place))) as { task_number?: number; summary?: string; clarify?: string };
    if (!result.task_number || !result.summary) return { body: result.clarify ?? SOMETHING_WRONG };
    const n = result.task_number;
    return {
      body: result.summary,
      buttons: [
        { id: `approve #${n}`, title: `✅ Approve #${n}`.slice(0, 20) },
        { id: `cancel #${n}`, title: '❌ Cancel' },
      ],
      prompt: `Task #${n}: approve it?`,
    };
  }

  /**
   * What only the database knows: the warehouse is one this person may act in, and the storage location is an active one of
   * that warehouse (a warehouse's only location is used without asking; with several the person must have chosen). A string is
   * the problem, in words.
   */
  private async place(user: NonNullable<Awaited<ReturnType<LinkService['buildRequestUser']>>>, value: AddProductAnswer): Promise<{ warehouse: string; storageLocationId?: string; storageLabel?: string } | string> {
    if (!accessibleShopIds(user).includes(value.warehouseId)) return 'That warehouse is not one you can use. Choose another.';
    const shop = await this.prisma.shop.findFirst({ where: { id: value.warehouseId, isActive: true }, select: { shopName: true } });
    if (!shop) return 'That warehouse is not available. Choose another.';
    const locations = await this.prisma.storageLocation.findMany({ where: { shopId: value.warehouseId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
    const label = (l: { code: string; name: string | null }) => l.name?.trim() || l.code;

    if (value.storageLocationId) {
      const chosen = locations.find((l) => l.id === value.storageLocationId);
      if (!chosen) return 'That storage location does not belong to the warehouse you chose. Choose one of its locations.';
      return { warehouse: shop.shopName, storageLocationId: chosen.id, storageLabel: label(chosen) };
    }
    if (locations.length === 1) return { warehouse: shop.shopName, storageLocationId: locations[0]!.id, storageLabel: label(locations[0]!) };
    if (locations.length > 1) return 'Choose a storage location for this warehouse.';
    return { warehouse: shop.shopName };
  }

  private draftInput(value: AddProductAnswer, place: { warehouse: string; storageLocationId?: string; storageLabel?: string }): Record<string, unknown> {
    return {
      description: value.name,
      category: value.category,
      uom: value.unit,
      selling_price: value.sellingPrice,
      purchase_price: value.purchasePrice,
      gst_rate: value.gstRate,
      ...(value.brand ? { brand: value.brand } : {}),
      ...(value.hsnCode ? { hsn_code: value.hsnCode } : {}),
      shop_id: value.warehouseId,
      ...(place.storageLocationId ? { storage_location_id: place.storageLocationId } : {}),
      opening_stock: value.openingStock,
      warehouse_label: place.warehouse,
      ...(place.storageLabel ? { storage_location_label: place.storageLabel } : {}),
    };
  }

  /** Says what was wrong and opens the form again with the answers that were fine (or, if it cannot, says where to start). */
  private async again(link: UserChannelLink, user: NonNullable<Awaited<ReturnType<LinkService['buildRequestUser']>>>, conversation: Conversation, problems: string[], prefill: Parameters<AddProductFormService['open']>[3]): Promise<OutboundReply> {
    const list = problems.map((p) => `• ${p}`).join('\n');
    const reopened = await this.form.open(link, user, conversation.id, prefill ?? {});
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Products, then Add a product.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }

  /** The answer's reply for a message that is not a usable form (no token, not JSON). */
  static unreadable(): OutboundReply {
    return { body: SESSION_PROBLEM_REPLY.unknown! };
  }
}

