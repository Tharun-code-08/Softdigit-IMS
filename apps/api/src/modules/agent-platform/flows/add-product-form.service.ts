import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { ALLOWED_GST_RATES } from '@/common/utils/gst-engine';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { ProductCategoriesService } from '@/modules/products/product-categories.service';
import { STANDARD_UOMS } from '@/modules/units/units.service';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import {
  ADD_PRODUCT_FLOW,
  ADD_PRODUCT_SCREEN,
  NO_STORAGE,
  type AddProductData,
  type FlowOption,
  type StorageUpdate,
} from './add-product.flow';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';

/** What the person or the assistant already knows about the product: it fills the form's fields. */
export type AddProductPrefill = Partial<{
  name: string;
  category: string;
  brand: string;
  unit: string;
  sellingPrice: number;
  purchasePrice: number;
  gstRate: number;
  hsnCode: string;
  warehouseId: string;
  openingStock: number;
}>;

/** The company's own lists the form offers, for this person: only shops they may act in. */
export type ProductOffer = {
  categories: string[];
  units: Array<{ code: string; name: string }>;
  gstRates: number[];
  warehouses: Array<{ id: string; name: string; locations: Array<{ id: string; label: string }> }>;
};

/** What was offered, kept with the session so an answer can be checked against it (the database stays the authority). */
export type OfferContext = { categories: string[]; units: string[]; gst: string[]; warehouses: string[]; locations: string[] };

/** A form's data larger than this is not sent: it would be refused, or slow to open on a phone. */
const MAX_DATA_BYTES = 100_000;
const CTA = 'Add product';
const INTRO = 'I’ll open a short form for the product details. Choose from the lists, then review it here before it is saved.';

const num = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '' : String(v));
const rateId = (rate: number) => String(rate);

/**
 * Opens the "Add product" form for a linked person: loads the company's categories, units, GST rates, warehouses and each
 * warehouse's storage locations as that person (their shops only), puts them into the form message with any starting values,
 * and starts a session that the answer will find. The form never writes anything: its answer becomes an ordinary draft.
 */
@Injectable()
export class AddProductFormService {
  private readonly logger = new Logger(AddProductFormService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: ProductCategoriesService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_ADD_PRODUCT_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_ADD_PRODUCT_ID')?.trim() ?? '';
  }

  /** `draft` opens the unpublished version, for testing before publishing (WHATSAPP_FLOWS_MODE=draft). */
  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /**
   * The form as a reply, or null when it cannot be offered (not set up, the person may not add products, or the module is
   * off): the caller then carries on in chat as before.
   */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: AddProductPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId)) return null;
    if (ToolRegistry.missingPermission(user, this.registry.get('create_product'))) return null;
    if (!user.companyId || !(await this.modules.isEnabled(user.companyId, user.shopId ?? null, 'products'))) return null;

    const offer = await this.loadOffer(user);
    if (offer.warehouses.length === 0) return null;
    const { data, context } = this.buildForm(offer, prefill, user.shopId ?? null);
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_DATA_BYTES) {
      this.logger.warn(`Add product form for company ${user.companyId} is too large to send; carrying on in chat`);
      return null;
    }
    const { token } = await this.sessions.open({ link, conversationId, flowKey: ADD_PRODUCT_FLOW, context: context as unknown as Prisma.InputJsonValue });
    return {
      body: INTRO,
      flow: { flowKey: ADD_PRODUCT_FLOW, flowId: this.flowId(), token, cta: CTA, screen: ADD_PRODUCT_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() },
    };
  }

  /** Reads the lists as this person: their shops only, and only what is switched on. */
  async loadOffer(user: RequestUser): Promise<ProductOffer> {
    const companyId = user.companyId!;
    const shopIds = accessibleShopIds(user);
    const [categories, uoms, shops, locations] = await Promise.all([
      this.categories.list(user),
      this.prisma.uom.findMany({ where: { companyId, isActive: true }, select: { code: true, name: true }, orderBy: { code: 'asc' } }),
      shopIds.length ? this.prisma.shop.findMany({ where: { id: { in: shopIds }, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' } }) : Promise.resolve([] as Array<{ id: string; shopName: string }>),
      shopIds.length ? this.prisma.storageLocation.findMany({ where: { shopId: { in: shopIds }, isActive: true }, select: { id: true, shopId: true, code: true, name: true }, orderBy: [{ shopId: 'asc' }, { code: 'asc' }] }) : Promise.resolve([] as Array<{ id: string; shopId: string; code: string; name: string | null }>),
    ]);
    const names = [...new Set(categories.map((c) => c.name))];
    return {
      categories: names.length ? names : ['General'],
      units: uoms.length ? uoms : STANDARD_UOMS.map(({ code, name }) => ({ code, name })),
      gstRates: [...ALLOWED_GST_RATES],
      warehouses: shops.map((shop) => ({
        id: shop.id,
        name: shop.shopName,
        locations: locations.filter((l) => l.shopId === shop.id).map((l) => ({ id: l.id, label: l.name?.trim() || l.code })),
      })),
    };
  }

  /** What choosing a warehouse does to the storage location dropdown: with several locations the person picks, with one it is used, with none the dropdown is hidden. */
  storageUpdate(locations: Array<{ id: string; label: string }>): StorageUpdate {
    if (locations.length === 0) return NO_STORAGE;
    const options: FlowOption[] = locations.slice(0, FLOW_LIMITS.options).map((l) => ({ id: l.id, title: optionTitle(l.label) }));
    const several = locations.length > 1;
    return { storage_locations: options, storage_visible: several, storage_required: several };
  }

  /** The screen's data and what was offered, from the lists and the starting values (values that were not offered are dropped). */
  buildForm(offer: ProductOffer, prefill: AddProductPrefill, defaultShopId: string | null): { data: AddProductData; context: OfferContext } {
    const categories = offer.categories.slice(0, FLOW_LIMITS.options);
    const units = offer.units.slice(0, FLOW_LIMITS.options);
    const warehouses = offer.warehouses.slice(0, FLOW_LIMITS.options);

    const category = prefill.category && categories.find((c) => c.toLowerCase() === prefill.category!.trim().toLowerCase());
    const unit = units.find((u) => u.code.toUpperCase() === (prefill.unit ?? 'NOS').trim().toUpperCase())?.code ?? '';
    const gst = prefill.gstRate !== undefined && offer.gstRates.includes(prefill.gstRate) ? rateId(prefill.gstRate) : '';
    // The warehouse they said, if it is one they may use; else their own shop; a single warehouse needs no choosing.
    const chosen = warehouses.find((w) => w.id === prefill.warehouseId) ?? warehouses.find((w) => w.id === defaultShopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
    const update = chosen ? this.storageUpdate(chosen.locations) : NO_STORAGE;

    const data: AddProductData = {
      categories: categories.map((c) => ({ id: c, title: optionTitle(c) })),
      units: units.map((u) => ({ id: u.code, title: optionTitle(u.name), description: u.code })),
      gst_rates: offer.gstRates.map((r) => ({ id: rateId(r), title: `${r}%` })),
      warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name), 'on-select-action': { name: 'update_data', payload: this.storageUpdate(w.locations) } })),
      storage_locations: update.storage_locations,
      storage_visible: update.storage_visible,
      storage_required: update.storage_required,
      init_name: (prefill.name ?? '').trim().slice(0, 120),
      init_category: category || '',
      init_brand: (prefill.brand ?? '').trim().slice(0, 60),
      init_unit: unit,
      init_selling: num(prefill.sellingPrice),
      init_purchase: num(prefill.purchasePrice),
      init_gst: gst,
      init_hsn: (prefill.hsnCode ?? '').replace(/\D/g, '').slice(0, 8),
      init_warehouse: chosen?.id ?? '',
      // A location is preselected only when there is just one: with several the person chooses.
      init_storage: chosen && chosen.locations.length === 1 ? chosen.locations[0]!.id : '',
      init_opening: num(prefill.openingStock),
    };
    const context: OfferContext = {
      categories,
      units: units.map((u) => u.code),
      gst: offer.gstRates.map(rateId),
      warehouses: warehouses.map((w) => w.id),
      locations: warehouses.flatMap((w) => w.locations.map((l) => l.id)),
    };
    return { data, context };
  }
}
