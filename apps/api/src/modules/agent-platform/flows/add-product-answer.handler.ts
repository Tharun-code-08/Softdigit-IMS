import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { CatalogWriteToolsService } from '../ai/tools/write/catalog-write-tools.service';
import { ToolRegistry, type AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { checkAddProductAnswer, type AddProductAnswer } from './add-product-answer';
import { AddProductFormService, type AddProductPrefill, type OfferContext } from './add-product-form.service';
import { ADD_PRODUCT_FLOW } from './add-product.flow';
import { approvalReply, FlowFormRegistry, problemList, SOMETHING_WRONG_REPLY, type FlowFormHandler, type FormAnswer } from './flow-form';

type Place = { warehouse: string; storageLocationId?: string; storageLabel?: string };

/**
 * Takes a finished "Add product" form and turns it into a draft the person approves in the chat. Every dropdown value is checked
 * against what the form offered and, again, against the database as that person (their shops, their storage locations, their
 * permission, the module being on). The form never creates a product: it makes the same draft the assistant makes, so
 * numbering, stock, audit and limits stay on the one path that approving runs.
 */
@Injectable()
export class AddProductAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = ADD_PRODUCT_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly tools: ToolRegistry,
    private readonly catalog: CatalogWriteToolsService,
    private readonly form: AddProductFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (ToolRegistry.missingPermission(user, this.tools.get('create_product'))) return { body: '⛔ Your account may not add products.' };
    if (!user.companyId || !(await this.modules.isEnabled(user.companyId, user.shopId ?? null, 'products'))) return { body: '⛔ Products are switched off for your workspace.' };

    const offered = (session.context ?? null) as OfferContext | null;
    const checked = checkAddProductAnswer(answer, offered);
    const problems: string[] = checked.ok ? [] : [...checked.problems];
    let prefill: AddProductPrefill | undefined = checked.ok ? undefined : checked.prefill;

    let place: Place | null = null;
    if (checked.ok) {
      const found = await this.place(user, checked.value);
      if (typeof found === 'string') {
        problems.push(found);
        const v = checked.value;
        prefill = { name: v.name, category: v.category, brand: v.brand, unit: v.unit, sellingPrice: v.sellingPrice, purchasePrice: v.purchasePrice, gstRate: v.gstRate, hsnCode: v.hsnCode, warehouseId: v.warehouseId, openingStock: v.openingStock };
      } else place = found;
    }
    if (problems.length > 0 || !checked.ok || !place) return this.again(link, user, conversation.id, problems, prefill);

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId, conversationId: conversation.id, linkId: link.id });
    const result = (await this.catalog.draftCreateProduct(ctx, this.draftInput(checked.value, place))) as { task_number?: number; summary?: string; clarify?: string };
    if (!result.task_number || !result.summary) return { body: result.clarify ?? SOMETHING_WRONG_REPLY };
    return approvalReply(result.task_number, result.summary);
  }

  /**
   * What only the database knows: the warehouse is one this person may act in, and the storage location is an active one of
   * that warehouse (a warehouse's only location is used without asking; with several the person must have chosen). A string is
   * the problem, in words.
   */
  private async place(user: RequestUser, value: AddProductAnswer): Promise<Place | string> {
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

  private draftInput(value: AddProductAnswer, place: Place): Record<string, unknown> {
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
  private async again(link: FormAnswer['link'], user: RequestUser, conversationId: string, problems: string[], prefill: AddProductPrefill | undefined): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill ?? {});
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Products, then Add a product.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
