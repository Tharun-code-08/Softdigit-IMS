import { Injectable } from '@nestjs/common';
import { matchProduct, nameWords, productsHinted, productsNamed, productsSounded, type AliasRow, type ProductCandidate } from '@/common/matching/name-matching';
import type { RequestUser } from '@/common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '@/common/utils/shop-scope';
import { SERVICE_PLACEHOLDER_WHERE } from '@/modules/products/products.service';
import { PrismaService } from '@/prisma/prisma.service';
import { looksLikeShopId } from './shop-ref';
import { UNIT_FACTS, type UnitFacts } from '@/modules/units/stock-unit';
import { ToolRefusal } from './tool-refusal';

/** A product as the drafting tools need it. */
export type FoundProduct = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: unknown;
  sellingPrice: unknown;
  isActive: boolean;
  plants: Array<{ shopId: string }>;
  expiryTracking?: string;
} & UnitFacts;
export type ProductCandidateView = { id: string; productCode: string; description: string };
/** Not surely one product: what to tell the model, and the products it may be (best first). */
export type NotFound = { clarify: string; candidates?: ProductCandidateView[]; /** The product is known, but cannot be used here as it is. */ known?: true };

/** What a model writes in place of an id it does not have. */
const NO_ID = /^(?:|unknown|null|undefined|none|n\/?a|new|\?+)$/i;
const view = (p: FoundProduct): ProductCandidateView => ({ id: p.id, productCode: p.productCode, description: p.description });

/**
 * One person's products, loaded once and searched as often as a message has lines: by code, barcode, a name learned before,
 * the name however it is spelt or ordered. The same matching reads photos and bills (common/matching).
 */
export class ProductFinder {
  private readonly byId: Map<string, FoundProduct>;
  private readonly active: ProductCandidate[];
  private readonly retired: ProductCandidate[];

  constructor(
    rows: Array<FoundProduct & { barcodes?: string[] }>,
    private readonly aliases: readonly AliasRow[],
    private readonly shopId: string | undefined,
    private readonly shopNames: ReadonlyMap<string, string>,
    /** Also takes a product that was switched off (to change or restore it). */
    private readonly retiredToo: boolean,
  ) {
    this.byId = new Map(rows.map((r) => [r.id, r]));
    const candidate = (r: FoundProduct & { barcodes?: string[] }): ProductCandidate => ({ id: r.id, productCode: r.productCode ?? '', description: r.description ?? '', uom: r.uom ?? '', gstRate: 0, barcodes: r.barcodes ?? [] });
    this.active = rows.filter((r) => r.isActive !== false).map(candidate);
    this.retired = rows.filter((r) => r.isActive === false).map(candidate);
  }

  /** The words a tool was given for a product: its query, or a code or name put where the id belongs. */
  static said(input: { product_id?: unknown; product_query?: unknown }): string {
    const id = typeof input.product_id === 'string' ? input.product_id.trim() : '';
    const query = String(input.product_query ?? '').trim();
    return query || (NO_ID.test(id) ? '' : id);
  }

  /** The one product meant, or what to ask. Throws (for the model to read) when no product was given at all. */
  find(input: { product_id?: unknown; product_query?: unknown }): FoundProduct | NotFound {
    const id = typeof input.product_id === 'string' ? input.product_id.trim() : '';
    const known = this.byId.get(id);
    if (known) return this.usable(known);
    const said = ProductFinder.said(input);
    if (!said || (looksLikeShopId(said) && !input.product_query)) throw new ToolRefusal('Each line needs product_query: the product name or code as the person wrote it.');
    return this.named(said);
  }

  /** The products a name may mean, best first: the one meant, or everything close to it. */
  search(said: string, limit = 8): FoundProduct[] {
    const match = matchProduct({ name: said }, this.pool(), this.aliases);
    const ids = [...new Set([match.productId, match.onlyFit, ...match.suggestions.map((s) => s.productId)])];
    return ids.flatMap((id) => (id ? [this.byId.get(id)!] : [])).slice(0, limit);
  }

  /** The products a message surely names (their code, barcode or full name stands in it). */
  namedIn(text: string): FoundProduct[] {
    return productsNamed(text, this.active).map((p) => this.byId.get(p.id)!);
  }

  /** The products a message names in other letters, with the words it uses: to be shown to the person. */
  soundedIn(text: string): Array<{ said: string; product: FoundProduct }> {
    return productsSounded(text, this.active).map((s) => ({ said: s.said, product: this.byId.get(s.product.id)! }));
  }

  /** The products a message may mean by one word of their name ("maggi", "மேகி"). */
  hintedIn(text: string): FoundProduct[] {
    return productsHinted(text, this.active).map((p) => this.byId.get(p.id)!);
  }

  /** A product already called this, whatever the spacing, case or plural; null when there is none. */
  sameName(name: string): FoundProduct | null {
    const key = nameWords(name).join('');
    return key ? ([...this.byId.values()].find((p) => nameWords(p.description).join('') === key) ?? null) : null;
  }

  private pool(): ProductCandidate[] {
    return this.retiredToo ? (this.both ??= [...this.active, ...this.retired]) : this.active;
  }
  private both?: ProductCandidate[];

  private named(said: string): FoundProduct | NotFound {
    const match = matchProduct({ name: said }, this.pool(), this.aliases);
    const only = match.productId ?? match.onlyFit;
    if (only) return this.usable(this.byId.get(only)!);
    const near = match.suggestions.map((s) => this.byId.get(s.productId)!);
    // Kept in this store first: that is where the document is for.
    if (this.shopId) near.sort((a, b) => Number(this.isHere(b)) - Number(this.isHere(a)));
    if (near.length) {
      return {
        clarify: `Several products are close to "${said}": ${near.map((p) => `${p.description} (${p.productCode})`).join(', ')}. Ask the person which one they mean, showing these names; if it is none of them, offer to add it as a new product.`,
        candidates: near.map(view),
      };
    }
    const old = this.retiredToo ? null : matchProduct({ name: said }, this.retired, []);
    const oldId = old?.productId ?? old?.onlyFit;
    if (oldId) return { clarify: `${this.byId.get(oldId)!.description} is switched off in the product list. Tell the person, and offer to switch it on again (update_product with is_active true).`, known: true };
    return { clarify: `"${said}" is not in the product list. Tell the person, and offer to add it as a new product (create_product): the code is given by itself, only the selling price is needed.` };
  }

  private isHere(p: FoundProduct): boolean {
    return !this.shopId || p.plants.some((plant) => plant.shopId === this.shopId);
  }

  private usable(p: FoundProduct): FoundProduct | NotFound {
    if (p.isActive === false && !this.retiredToo) return { clarify: `${p.description} (${p.productCode}) is switched off in the product list. Tell the person, and offer to switch it on again (update_product with is_active true).`, known: true };
    if (this.isHere(p)) return p;
    const where = p.plants.map((plant) => this.shopNames.get(plant.shopId)).filter(Boolean).join(', ');
    return {
      clarify: `${p.description} (${p.productCode}) is not kept in ${this.shopNames.get(this.shopId!) ?? 'this store'}; it is kept in ${where || 'another store'}. Ask the person whether to use that store (shop_id).`,
      candidates: [view(p)],
      known: true,
    };
  }
}

export const isNotFound = (found: FoundProduct | NotFound): found is NotFound => 'clarify' in found;

/** Loads what a person may see, for the drafting tools and the stock questions. Call inside the company's context. */
@Injectable()
export class ProductFinderService {
  constructor(private readonly prisma: PrismaService) {}

  async open(user: RequestUser, options: { shopId?: string; retiredToo?: boolean } = {}): Promise<ProductFinder> {
    const companyId = requireCompanyId(user);
    const shops = shopIdsForUser(user);
    const scope = shops && shops.length > 0 ? { shopId: { in: shops } } : { shop: { companyId } };
    const [rows, aliases, stores] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId, isTemplate: false, NOT: SERVICE_PLACEHOLDER_WHERE, plants: { some: scope } },
        select: {
          id: true, productCode: true, description: true, ...UNIT_FACTS, category: true, purchasePrice: true, sellingPrice: true, isActive: true, expiryTracking: true,
          plants: { where: scope, select: { shopId: true } },
          barcodes: { select: { barcode: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20_000,
      }),
      this.prisma.whatsAppIntakeProductAlias.findMany({ where: { companyId }, select: { supplierKey: true, aliasKey: true, productId: true } }),
      this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } }),
    ]);
    return new ProductFinder(
      rows.map((r) => ({ ...r, barcodes: r.barcodes.map((b) => b.barcode) })),
      aliases,
      options.shopId,
      new Map(stores.map((s) => [s.id, s.shopName])),
      options.retiredToo ?? false,
    );
  }
}

/** A product's id from what a model gave as one: the id itself, or the code or name of the product meant. */
export async function productIdOf(finder: ProductFinderService | null, user: RequestUser, value: unknown): Promise<string | undefined> {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  if (looksLikeShopId(value) || !finder) return value.trim();
  const found = (await finder.open(user, { retiredToo: true })).find({ product_query: value });
  if (isNotFound(found)) throw new ToolRefusal(found.clarify);
  return found.id;
}
