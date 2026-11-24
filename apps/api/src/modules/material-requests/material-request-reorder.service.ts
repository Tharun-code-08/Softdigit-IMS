import { Injectable } from '@nestjs/common';
import { AuditAction, MaterialRequestPurpose, MaterialRequestSource, MaterialRequestStatus, Prisma } from '@prisma/client';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';

/** Requests still on their way: a product on one of these isn't asked for again. */
const OPEN: MaterialRequestStatus[] = [MaterialRequestStatus.DRAFT, MaterialRequestStatus.PENDING_APPROVAL, MaterialRequestStatus.APPROVED];

export type ReorderRun = { requests: { id: string; requestNumber: string; shopId: string; lines: number }[]; checked: number; skippedOpen: number };

/** A product at a shop whose stock has fallen to its reorder level, and how much to ask for. */
export function dueForReorder(stock: number, minStockLevel: number, reorderQty: number) {
  return reorderQty > 0 && stock <= minStockLevel;
}

/**
 * B3.3b: raises material requests when stock falls to a reorder level. A product is reordered at a shop when its
 * plant there has a reorder quantity (the opt-in: a minimum level alone still only alerts) and the shop's stock is at
 * or below the minimum level. Each shop gets one draft request (source REORDER, to buy) for its products not
 * already on an open request there; people review it and send it for approval as usual.
 */
@Injectable()
export class MaterialRequestReorderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
  ) {}

  /** Companies with any reorder quantity set (the nightly run visits only these). */
  async companiesWithReorderLevels(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ company_id: string }[]>(Prisma.sql`
      SELECT DISTINCT s.company_id FROM product_plants pp JOIN shops s ON s.id = pp.shop_id
      WHERE pp.is_active AND pp.reorder_qty > 0 AND s.company_id IS NOT NULL`);
    return rows.map((r) => r.company_id);
  }

  /** Runs as the company (its RLS). `shopIds` narrows it (a person's own shops); `actorId` is who asked, if anyone. */
  async raise(companyId: string, opts: { shopIds?: string[]; actorId?: string | null } = {}): Promise<ReorderRun> {
    const plants = await this.prisma.productPlant.findMany({
      where: {
        isActive: true,
        reorderQty: { gt: 0 },
        shop: { companyId },
        ...(opts.shopIds ? { shopId: { in: opts.shopIds } } : {}),
        product: { companyId, isActive: true, isTemplate: false },
      },
      select: { productId: true, shopId: true, minStockLevel: true, reorderQty: true },
    });
    if (!plants.length) return { requests: [], checked: 0, skippedOpen: 0 };
    const balances = await this.stock.buildStockBalanceMap(this.prisma, [...new Set(plants.map((p) => p.productId))], [...new Set(plants.map((p) => p.shopId))]);
    const due = plants
      .map((p) => ({ ...p, stock: balances.get(`${p.productId}:${p.shopId}`) ?? 0 }))
      .filter((p) => dueForReorder(p.stock, Number(p.minStockLevel), Number(p.reorderQty)));
    if (!due.length) return { requests: [], checked: plants.length, skippedOpen: 0 };

    const open = await this.prisma.materialRequestItem.findMany({
      where: { productId: { in: due.map((d) => d.productId) }, request: { companyId, status: { in: OPEN }, shopId: { in: [...new Set(due.map((d) => d.shopId))] } } },
      select: { productId: true, request: { select: { shopId: true } } },
    });
    const onOpen = new Set(open.map((o) => `${o.productId}:${o.request.shopId}`));
    const wanted = due.filter((d) => !onOpen.has(`${d.productId}:${d.shopId}`));
    const byShop = new Map<string, typeof wanted>();
    for (const line of wanted) byShop.set(line.shopId, [...(byShop.get(line.shopId) ?? []), line]);

    const requests: ReorderRun['requests'] = [];
    for (const [shopId, lines] of byShop) {
      const requestDate = await shopToday(this.prisma, shopId);
      const created = await runSerializableTxWithRetry(this.prisma, async (tx) => {
        const requestNumber = await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'MR', date: new Date() });
        return tx.materialRequest.create({
          data: {
            companyId,
            shopId,
            requestNumber,
            requestDate,
            purpose: MaterialRequestPurpose.PURCHASE,
            source: MaterialRequestSource.REORDER,
            requestedById: opts.actorId ?? null,
            notes: 'Raised because stock fell to the reorder level.',
            items: {
              create: lines.map((l) => ({ companyId, productId: l.productId, quantity: l.reorderQty!, notes: `Stock ${l.stock}, reorder level ${Number(l.minStockLevel)}` })),
            },
          },
          select: { id: true, requestNumber: true },
        });
      });
      await this.audit.log({ companyId, userId: opts.actorId ?? null, action: AuditAction.CREATE, entityType: 'MATERIAL_REQUEST', entityId: created.id, newValues: { requestNumber: created.requestNumber, shopId, source: 'REORDER', lines: lines.length } });
      requests.push({ ...created, shopId, lines: lines.length });
    }
    return { requests, checked: plants.length, skippedOpen: due.length - wanted.length };
  }
}
