import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CommentedRecordType, Prisma } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../billing/subscription.service';
import { leadNotFound, visibleDeals, visibleTickets } from '../crm/access/crm-access';
import { LeadsService } from '../crm/leads/leads.service';
import { assertFeature } from '../crm/setup/crm-features';

const ticketNotFound = () => new NotFoundException('Complaint not found');
const dealNotFound = () => new NotFoundException('Deal not found');

/** How one record is looked up and who may open it. Throws what opening the record would. */
type Check = (user: RequestUser, companyId: string, id: string) => Promise<void>;

/** Whoever may open a record may read and add its comments. */
@Injectable()
export class RecordAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly leads: LeadsService,
  ) {}

  async require(user: RequestUser, type: CommentedRecordType, recordId: string): Promise<{ companyId: string }> {
    // "Anyone who can open it" means a person signed in, not another system.
    if (user.apiKeyId) throw new ForbiddenException('API keys cannot read or add comments');
    // Support looks at product data; what a team says to each other is theirs.
    if (user.supportSessionId) throw new ForbiddenException('Comments are not available during support access');
    const companyId = requireCompanyId(user);
    await this.checks[type](user, companyId, recordId);
    return { companyId };
  }

  /** Keeps a record that can be deleted while the comment is written, or refuses when it is gone. Only leads, deals and tickets are deleted. */
  async hold(tx: Prisma.TransactionClient, type: CommentedRecordType, recordId: string): Promise<void> {
    if (type === 'DEAL') {
      const deal = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_deals WHERE id = ${recordId}::uuid FOR KEY SHARE`;
      if (deal.length === 0) throw dealNotFound();
    }
    if (type === 'TICKET') {
      const ticket = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_complaints WHERE id = ${recordId}::uuid FOR KEY SHARE`;
      if (ticket.length === 0) throw ticketNotFound();
    }
    if (type !== 'LEAD') return;
    const there = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_leads WHERE id = ${recordId}::uuid FOR KEY SHARE`;
    if (there.length === 0) throw leadNotFound();
  }

  /** One entry for every kind of record: a kind without one does not compile. */
  private readonly checks: Record<CommentedRecordType, Check> = {
    PRODUCT: async (user, companyId, id) => {
      const product = await this.prisma.product.findFirst({
        where: { id, companyId },
        select: { plants: { select: { shopId: true } } },
      });
      // The same limit as opening the product: it must be stocked in one of the person's stores.
      const shops = shopIdsForUser(user);
      if (!product || (shops && !product.plants.some((plant) => shops.includes(plant.shopId)))) {
        throw new NotFoundException('Product not found');
      }
    },
    MATERIAL_REQUEST: async (user, companyId, id) => {
      const request = await this.prisma.materialRequest.findFirst({
        where: { id, companyId },
        select: { shopId: true, approvalId: true },
      });
      if (!request) throw new NotFoundException('Material request not found');
      // The person asked to approve it reads and answers from any store.
      const assigned =
        request.approvalId &&
        (await this.prisma.approvalRequest.findFirst({
          where: { id: request.approvalId, companyId, assignedTo: user.id },
          select: { id: true },
        }));
      if (!assigned) assertShopScope(user, request.shopId);
    },
    PURCHASE_ORDER: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.purchaseOrderHeader.findFirst({ where, select: { shopId: true } }), 'Purchase order');
    },
    GOODS_RECEIPT: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.goodsReceiptHeader.findFirst({ where, select: { shopId: true } }), 'Goods receipt');
    },
    GOODS_ISSUE: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.goodsIssueHeader.findFirst({ where, select: { shopId: true } }), 'Goods issue');
    },
    SUPPLIER_RETURN: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.supplierReturn.findFirst({ where, select: { shopId: true } }), 'Return');
    },
    STOCK_TRANSFER: async (user, companyId, id) => {
      const transfer = await this.prisma.stockTransferHeader.findFirst({
        where: { id, fromShop: { companyId } },
        select: { fromShopId: true, toShopId: true },
      });
      if (!transfer) throw new NotFoundException('Stock transfer not found');
      // Either end reads a transfer: the store that sends and the store that receives.
      if (!mayUse(user, transfer.fromShopId)) assertShopScope(user, transfer.toShopId);
    },
    STOCKTAKE: async (user, companyId, id) => {
      const where = { id, companyId };
      this.inStore(user, await this.prisma.stockCountSession.findFirst({ where, select: { shopId: true } }), 'Stocktake');
    },
    SALES_QUOTATION: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      const quote = await this.prisma.salesQuotationHeader.findFirst({ where, select: { shopId: true } });
      await this.subscriptions.assertFeatureForShop(this.inStore(user, quote, 'Sales quotation'), 'sales_quotations');
    },
    SALES_ORDER: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      const order = await this.prisma.salesOrderHeader.findFirst({ where, select: { shopId: true } });
      await this.subscriptions.assertFeatureForShop(this.inStore(user, order, 'Sales order'), 'sales_orders');
    },
    DELIVERY_NOTE: async (user, companyId, id) => {
      const where = { id, companyId };
      this.inStore(user, await this.prisma.deliveryNote.findFirst({ where, select: { shopId: true } }), 'Delivery note');
    },
    SUPPLIER_BILL: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.supplierBillHeader.findFirst({ where, select: { shopId: true } }), 'Supplier bill');
    },
    DAMAGED_STOCK: async (user, companyId, id) => {
      const where = { id, shop: { companyId } };
      this.inStore(user, await this.prisma.damagedStock.findFirst({ where, select: { shopId: true } }), 'Damage report');
    },
    // Not a matter of the store: a colleague's lead is not theirs to read.
    LEAD: async (user, _companyId, id) => {
      const { setup } = await this.leads.visible(user, id);
      assertFeature(setup, 'comments');
    },
    // The same people who see the ticket in the service desk, who may also see customers.
    TICKET: async (user, _companyId, id) => {
      const { scope, setup } = await this.leads.open(user);
      for (const feature of ['care', 'serviceDesk'] as const) assertFeature(setup, feature);
      if (!holdsPermission(user.permissions, 'shop:read')) throw new ForbiddenException('You may not see customers');
      if ((await this.prisma.crmComplaint.count({ where: { AND: [visibleTickets(scope), { id }] } })) === 0) throw ticketNotFound();
      assertFeature(setup, 'comments');
    },
    DEAL: async (user, _companyId, id) => {
      const { scope, setup } = await this.leads.open(user);
      assertFeature(setup, 'deals');
      if ((await this.prisma.crmDeal.count({ where: { AND: [visibleDeals(scope), { id }] } })) === 0) throw dealNotFound();
      assertFeature(setup, 'comments');
    },
  };

  /** A record of one store: it has to be there, and the store one of the person's. */
  private inStore(user: RequestUser, record: { shopId: string } | null, name: string): string {
    if (!record) throw new NotFoundException(`${name} not found`);
    assertShopScope(user, record.shopId);
    return record.shopId;
  }
}

function mayUse(user: RequestUser, shopId: string): boolean {
  try {
    assertShopScope(user, shopId);
    return true;
  } catch {
    return false;
  }
}
