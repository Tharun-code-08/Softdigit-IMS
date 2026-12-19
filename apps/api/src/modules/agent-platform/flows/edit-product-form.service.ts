import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { ALLOWED_GST_RATES } from '@/common/utils/gst-engine';
import { ProductCategoriesService } from '@/modules/products/product-categories.service';
import { ProductsService } from '@/modules/products/products.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { EDIT_PRODUCT_FLOW, EDIT_PRODUCT_SCREEN, STATUS_OPTIONS, type EditProductData } from './edit-product.flow';
import type { EditBefore, EditContext, EditPrefill } from './edit-product-answer';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';

const CTA = 'Edit product';
const INTRO = (label: string) => `I’ll open the details of ${label} to change. Anything you leave alone stays as it is, and you review the change here before it is saved.`;
const num = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '' : String(v));
const rateId = (rate: number) => String(rate);

/** What the products service returns for one product, as far as the form needs it. */
type ProductView = { id: string; description: string; productCode?: string | null; category: string; brand?: string | null; hsnCode?: string | null; sellingPrice: unknown; purchasePrice: unknown; gstRate?: unknown; isActive: boolean };

/**
 * Opens the "Edit product" form for one product: reads it as that person (their shops, their company), fills the form with its
 * current values, and starts a session. The product's id lives in the session, never in the form, so the answer cannot be pointed
 * at another product; what the person was shown is kept there too, so the answer is measured from what they saw.
 */
@Injectable()
export class EditProductFormService {
  private readonly logger = new Logger(EditProductFormService.name);

  constructor(
    private readonly products: ProductsService,
    private readonly categories: ProductCategoriesService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_EDIT_PRODUCT_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_EDIT_PRODUCT_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** Whether this person may edit products at all, and the module is on: checked before anything is read. */
  async mayEdit(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('update_product'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'products'));
  }

  /**
   * The form as a reply; a line when the product cannot be found (not theirs, or gone); null when the form cannot be offered
   * (not set up, not allowed, module off), and the caller carries on in chat.
   */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, productId: string, prefill: EditPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayEdit(user))) return null;
    let product: ProductView;
    try {
      product = (await this.products.get(user, productId)) as unknown as ProductView;
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that product any more.' };
      throw err;
    }

    const before = this.before(product);
    const names = (await this.categories.list(user)).map((c) => c.name);
    // The product's own category is always one of the choices, even if the list no longer has it.
    const categories = [...new Set([before.category, ...names])].filter(Boolean).slice(0, FLOW_LIMITS.options);
    const { data, context } = this.buildForm(product, before, categories, prefill);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: EDIT_PRODUCT_FLOW, context: context as unknown as Prisma.InputJsonValue });
    const label = `*${product.description}*${product.productCode ? ` (${product.productCode})` : ''}`;
    return { body: INTRO(label), flow: { flowKey: EDIT_PRODUCT_FLOW, flowId: this.flowId(), token, cta: CTA, screen: EDIT_PRODUCT_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** The product's values as the person is shown them. */
  before(product: ProductView): EditBefore {
    const gst = product.gstRate === null || product.gstRate === undefined ? null : Number(product.gstRate);
    return {
      name: product.description,
      category: product.category,
      brand: product.brand?.trim() ?? '',
      sellingPrice: Number(product.sellingPrice ?? 0),
      purchasePrice: Number(product.purchasePrice ?? 0),
      gstRate: gst !== null && Number.isFinite(gst) ? gst : null,
      hsnCode: (product.hsnCode ?? '').replace(/\D/g, ''),
      active: product.isActive,
    };
  }

  /** The screen's data and the session's memory of it. Starting values the person gave (after a problem) win over the product's. */
  buildForm(product: ProductView, before: EditBefore, categories: string[], prefill: EditPrefill): { data: EditProductData; context: EditContext } {
    const gstOffered = [...ALLOWED_GST_RATES] as number[];
    const gst = prefill.gstRate ?? before.gstRate;
    const category = prefill.category && categories.find((c) => c.toLowerCase() === prefill.category!.toLowerCase());
    const active = prefill.active ?? before.active;
    const heading = `Editing ${product.description}${product.productCode ? ` (${product.productCode})` : ''}`;
    const data: EditProductData = {
      categories: categories.map((c) => ({ id: c, title: optionTitle(c) })),
      gst_rates: gstOffered.map((r) => ({ id: rateId(r), title: `${r}%` })),
      statuses: STATUS_OPTIONS,
      heading: heading.length <= FLOW_LIMITS.heading ? heading : `${heading.slice(0, FLOW_LIMITS.heading - 1).trimEnd()}…`,
      init_name: (prefill.name ?? before.name).slice(0, 120),
      init_category: category || (categories.includes(before.category) ? before.category : ''),
      init_brand: (prefill.brand ?? before.brand).slice(0, 60),
      init_selling: num(prefill.sellingPrice ?? before.sellingPrice),
      init_purchase: num(prefill.purchasePrice ?? before.purchasePrice),
      // A rate the product has that the form does not offer starts empty: it is kept as it is unless a rate is chosen.
      init_gst: gst !== null && gstOffered.includes(gst) ? rateId(gst) : '',
      init_hsn: (prefill.hsnCode ?? before.hsnCode).slice(0, 8),
      init_status: active ? 'active' : 'inactive',
    };
    const context: EditContext = { productId: product.id, categories, gst: gstOffered.map(rateId), before };
    return { data, context };
  }
}
