import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CommentedRecordType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';

/** Whoever may open a record may read and add its comments. */
@Injectable()
export class RecordAccess {
  constructor(private readonly prisma: PrismaService) {}

  async require(user: RequestUser, type: CommentedRecordType, recordId: string): Promise<{ companyId: string }> {
    // "Anyone who can open it" means a person signed in, not another system.
    if (user.apiKeyId) throw new ForbiddenException('API keys cannot read or add comments');
    // Support looks at product data; what a team says to each other is theirs.
    if (user.supportSessionId) throw new ForbiddenException('Comments are not available during support access');
    const companyId = requireCompanyId(user);
    if (type === 'PRODUCT') {
      const product = await this.prisma.product.findFirst({
        where: { id: recordId, companyId },
        select: { plants: { select: { shopId: true } } },
      });
      // The same limit as opening the product: it must be stocked in one of the person's stores.
      const shops = shopIdsForUser(user);
      if (!product || (shops && !product.plants.some((plant) => shops.includes(plant.shopId)))) {
        throw new NotFoundException('Product not found');
      }
      return { companyId };
    }
    if (type === 'MATERIAL_REQUEST') {
      const request = await this.prisma.materialRequest.findFirst({
        where: { id: recordId, companyId },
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
      return { companyId };
    }
    const where = { id: recordId, shop: { companyId } };
    const document =
      type === 'PURCHASE_ORDER'
        ? await this.prisma.purchaseOrderHeader.findFirst({ where, select: { shopId: true } })
        : await this.prisma.goodsReceiptHeader.findFirst({ where, select: { shopId: true } });
    if (!document) throw new NotFoundException(type === 'PURCHASE_ORDER' ? 'Purchase order not found' : 'Goods receipt not found');
    assertShopScope(user, document.shopId);
    return { companyId };
  }
}
