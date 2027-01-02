import { Injectable } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { RECORD_PAGES, type RecordKind } from '../../../assistant/page-context';
import { DocumentFinderService, numbered } from '../../../menu/document-finder.service';
import { numberRank } from '../../../menu/document-request';
import { PartyFinderService } from '../party-finder.service';
import { isNotFound, ProductFinderService } from '../product-finder.service';

/** The one record that was named; what to ask when several fit; null when none does. */
export type Named = { id: string } | { clarify: string } | null;

/** A document that has the number, with what tells it from another of the same number. */
type Candidate = { id: string; number: string; party?: string | null; shop?: string; date: Date | null };

/** Rows looked through for a number, newest first. */
const POOL = 100;
/** Asked about by name; more than these are only counted. */
const MOST_ASKED = 5;

const SHOP = { select: { shopName: true } } as const;

/** "Supplier bill no. 12": the kind is known already, and is no part of the number. */
export const numberIn = (said: string) => said.replace(/^[\p{L}\s]*\b(?:order|invoice|bill|receipt|issue|transfer|count|quotation|quote|note)\b[\s#:.]*(?:(?:no|number)\b[\s#:.]*)?/iu, '') || said;

/** The record a person names by its number or name, in the shops of `user`, who is the reader of that kind's page. */
@Injectable()
export class RecordFinderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentFinderService,
    private readonly parties: PartyFinderService,
    private readonly products: ProductFinderService,
  ) {}

  async find(user: RequestUser, kind: RecordKind, said: string): Promise<Named> {
    const shopIds = accessibleShopIds(user);
    const number = numberIn(said);
    switch (kind) {
      case 'customer': {
        if (!shopIds.length) return null;
        const found = await this.parties.customer(user, said, shopIds.length === 1 ? shopIds[0] : undefined);
        return 'clarify' in found ? { clarify: found.clarify } : { id: found.id };
      }
      case 'supplier': {
        const found = await this.parties.supplier(user, said);
        return found && ('clarify' in found ? { clarify: found.clarify } : { id: found.id });
      }
      case 'product': {
        const found = (await this.products.open(user, { retiredToo: true })).find({ product_query: said });
        return isNotFound(found) ? { clarify: found.clarify } : { id: found.id };
      }
      case 'invoice':
      case 'sales-order':
      case 'purchase-order':
      case 'goods-receipt':
      case 'supplier-bill':
        return choose(kind, number, (await this.documents.find(user, { kind, number, latest: false, outstanding: false })).items);
      default:
        return shopIds.length ? choose(kind, number, best(number, await this.candidates(kind, number, shopIds))) : null;
    }
  }

  /** The kinds that are not sent as a PDF, each from its own table. */
  private async candidates(kind: 'sales-quotation' | 'delivery-note' | 'goods-issue' | 'stock-transfer' | 'stock-count', number: string, shopIds: string[]): Promise<Candidate[]> {
    const shopId = { in: shopIds };
    const newest = { orderBy: { createdAt: 'desc' as const }, take: POOL };
    const customer = { select: { customerName: true } } as const;
    switch (kind) {
      case 'sales-quotation': {
        const rows = await this.prisma.salesQuotationHeader.findMany({ where: { shopId, ...numbered('quoteNumber', number) }, ...newest, select: { id: true, quoteNumber: true, quoteDate: true, shop: SHOP, customer } });
        return rows.map((row) => ({ id: row.id, number: row.quoteNumber, party: row.customer.customerName, shop: row.shop.shopName, date: row.quoteDate }));
      }
      case 'delivery-note': {
        const rows = await this.prisma.deliveryNote.findMany({ where: { shopId, ...numbered('dnNumber', number) }, ...newest, select: { id: true, dnNumber: true, dnDate: true, shop: SHOP, customer } });
        return rows.map((row) => ({ id: row.id, number: row.dnNumber, party: row.customer.customerName, shop: row.shop.shopName, date: row.dnDate }));
      }
      case 'goods-issue': {
        const rows = await this.prisma.goodsIssueHeader.findMany({ where: { shopId, ...numbered('giNumber', number) }, ...newest, select: { id: true, giNumber: true, giDate: true, shop: SHOP } });
        return rows.map((row) => ({ id: row.id, number: row.giNumber, shop: row.shop.shopName, date: row.giDate }));
      }
      case 'stock-transfer': {
        // Its page is for both shops: the one it leaves and the one it goes to.
        const rows = await this.prisma.stockTransferHeader.findMany({
          where: { AND: [{ OR: [{ fromShopId: shopId }, { toShopId: shopId }] }, numbered('transferNumber', number)] },
          ...newest,
          select: { id: true, transferNumber: true, transferDate: true, fromShop: SHOP, toShop: SHOP },
        });
        return rows.map((row) => ({ id: row.id, number: row.transferNumber, shop: `${row.fromShop.shopName} to ${row.toShop.shopName}`, date: row.transferDate }));
      }
      case 'stock-count': {
        const rows = await this.prisma.stockCountSession.findMany({ where: { shopId, ...numbered('sessionNumber', number) }, ...newest, select: { id: true, sessionNumber: true, createdAt: true, shopId: true } });
        const shops = await this.prisma.shop.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.shopId))] } }, select: { id: true, shopName: true } });
        const nameOf = new Map(shops.map((shop) => [shop.id, shop.shopName]));
        return rows.map((row) => ({ id: row.id, number: row.sessionNumber, shop: nameOf.get(row.shopId), date: row.createdAt }));
      }
    }
  }
}

/** Those that fit the number best, and none when none really fits: "12" is GI-00012, and not GI-00112. */
function best(number: string, found: Candidate[]): Candidate[] {
  const ranked = found.map((one) => ({ one, rank: numberRank(one.number, number) })).filter(({ rank }) => rank < 3);
  const least = Math.min(...ranked.map(({ rank }) => rank));
  return ranked.filter(({ rank }) => rank === least).map(({ one }) => one);
}

/** What was found under a number, all of it fitting equally well: the one that has it, or a question. A number that only holds what was said is never taken for it. */
function choose(kind: RecordKind, asked: string, found: Candidate[]): Named {
  const [first] = found;
  if (!first) return null;
  const hasIt = numberRank(first.number, asked) < 2;
  if (hasIt && found.length === 1) return { id: first.id };
  const { name } = RECORD_PAGES[kind];
  const named = found.slice(0, MOST_ASKED).map(({ number, party, shop, date }) => `${number}${party ? ` of ${party}` : ''} (${[shop, date?.toISOString().slice(0, 10)].filter(Boolean).join(', ')})`);
  const more = found.length - named.length;
  return {
    clarify: `${hasIt ? `${found.length} ${name}s have that number` : `No ${name} has the number "${asked}". Close to it`}: ${named.join(' or ')}${more > 0 ? `, and ${more} more` : ''}. Ask the person which one they mean, showing these, and then open it with its number and shop_id.`,
  };
}
