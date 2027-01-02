import { Injectable, Logger } from '@nestjs/common';
import { CommentedRecordType } from '@prisma/client';
import { TenantStorageService } from '../../common/observability/tenant-storage.service';
import { AttachmentStorage } from '../../common/storage/attachment-storage';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

const DAY_MS = 24 * 3600_000;
const KEPT_MS = 30 * DAY_MS;
const AT_ONCE = 100;
const ID = { id: true } as const;

export type CleanedUp = { files: number; comments: number; failed: number };

type CommentRef = { id: string; recordType: CommentedRecordType; recordId: string; orphanedAt: Date | null };

/**
 * Removes what nobody can reach any more: files of comments deleted 30 days ago, comments whose record has been gone
 * for 30 days, and stored objects left by uploads that broke off. What cannot be removed is tried again the next day.
 */
@Injectable()
export class RecordCommentCleanupService {
  private readonly logger = new Logger(RecordCommentCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AttachmentStorage,
    private readonly accounting: TenantStorageService,
  ) {}

  /** For every company, as that company; called with system access, which finds them. */
  async run(now = new Date()): Promise<CleanedUp> {
    const total: CleanedUp = { files: 0, comments: 0, failed: 0 };
    const withComments = await this.prisma.recordComment.groupBy({ by: ['companyId'], orderBy: { companyId: 'asc' } });
    const withObjects = await this.prisma.tenantStorageObject.groupBy({
      by: ['companyId'],
      where: this.oldObjects(now),
      orderBy: { companyId: 'asc' },
    });
    for (const companyId of new Set([...withComments, ...withObjects].map((row) => row.companyId))) {
      try {
        // Not as a job of the company: files have to go also when its plan has ended.
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
          await this.deletedFiles(companyId, now, total);
          await this.goneRecords(companyId, now, total);
          await this.unusedObjects(companyId, now, total);
        });
      } catch (error) {
        total.failed += 1;
        this.logger.error(`Comment files of company ${companyId} were not cleaned up: ${reason(error)}`);
      }
    }
    if (total.files || total.comments || total.failed) {
      this.logger.log(`Comments: removed ${total.files} files and ${total.comments} comments of gone records; ${total.failed} failed`);
    }
    return total;
  }

  /** Also those whose removal broke off: it is tried again. */
  private oldObjects(now: Date) {
    return { storageKind: this.storage.kind(), status: { in: ['ACTIVE' as const, 'DELETING' as const] }, createdAt: { lt: new Date(now.getTime() - DAY_MS) } };
  }

  private async remove(companyId: string, key: string, total: CleanedUp): Promise<boolean> {
    try {
      await this.accounting.remove(companyId, this.storage.kind(), key, () => this.storage.remove(key));
      total.files += 1;
      return true;
    } catch (error) {
      total.failed += 1;
      this.logger.warn(`A comment file of company ${companyId} was not removed: ${reason(error)}`);
      return false;
    }
  }

  private async deletedFiles(companyId: string, now: Date, total: CleanedUp): Promise<void> {
    await pages(
      (after) =>
        this.prisma.recordAttachment.findMany({
          where: {
            companyId,
            fileRemovedAt: null,
            storageKey: { not: null },
            deletedAt: { lte: new Date(now.getTime() - KEPT_MS) },
            ...after,
          },
          orderBy: { id: 'asc' },
          take: AT_ONCE,
        }),
      async (files) => {
        for (const file of files) {
          if (await this.remove(companyId, file.storageKey!, total)) {
            await this.prisma.recordAttachment.update({ where: { id: file.id }, data: { fileRemovedAt: now } });
          }
        }
      },
    );
  }

  private async goneRecords(companyId: string, now: Date, total: CleanedUp): Promise<void> {
    await pages(
      (after) =>
        this.prisma.recordComment.findMany({
          where: { companyId, ...after },
          select: { id: true, recordType: true, recordId: true, orphanedAt: true },
          orderBy: { id: 'asc' },
          take: AT_ONCE,
        }),
      async (comments: CommentRef[]) => {
        const there = await this.existing(companyId, comments);
        const gone = comments.filter((comment) => !there.has(comment.recordId));
        const back = comments.filter((comment) => there.has(comment.recordId) && comment.orphanedAt);
        const fresh = gone.filter((comment) => !comment.orphanedAt);
        if (back.length) await this.mark(companyId, back, null);
        if (fresh.length) await this.mark(companyId, fresh, now);
        for (const comment of gone) {
          if (!comment.orphanedAt || comment.orphanedAt.getTime() > now.getTime() - KEPT_MS) continue;
          await this.purge(companyId, comment.id, total);
        }
      },
    );
  }

  private mark(companyId: string, comments: CommentRef[], orphanedAt: Date | null) {
    return this.prisma.recordComment.updateMany({
      where: { companyId, id: { in: comments.map((comment) => comment.id) } },
      data: { orphanedAt },
    });
  }

  /** The files first: a row that goes before its file would leave the file behind unnoticed. */
  private async purge(companyId: string, commentId: string, total: CleanedUp): Promise<void> {
    const files = await this.prisma.recordAttachment.findMany({
      where: { companyId, commentId, storageKey: { not: null }, fileRemovedAt: null },
    });
    for (const file of files) if (!(await this.remove(companyId, file.storageKey!, total))) return;
    await this.prisma.recordComment.delete({ where: { id: commentId } });
    total.comments += 1;
  }

  /**
   * How each kind of record is found. One entry for every kind: a kind that was left out would have its comments
   * taken for those of deleted records and removed after 30 days.
   */
  private readonly find: Record<CommentedRecordType, (ids: string[], companyId: string) => Promise<{ id: string }[]>> = {
    PRODUCT: (ids, companyId) => this.prisma.product.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    MATERIAL_REQUEST: (ids, companyId) => this.prisma.materialRequest.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    PURCHASE_ORDER: (ids, companyId) => this.prisma.purchaseOrderHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    GOODS_RECEIPT: (ids, companyId) => this.prisma.goodsReceiptHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    GOODS_ISSUE: (ids, companyId) => this.prisma.goodsIssueHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    SUPPLIER_RETURN: (ids, companyId) => this.prisma.supplierReturn.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    STOCK_TRANSFER: (ids, companyId) => this.prisma.stockTransferHeader.findMany({ where: { id: { in: ids }, fromShop: { companyId } }, select: ID }),
    STOCKTAKE: (ids, companyId) => this.prisma.stockCountSession.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    SALES_QUOTATION: (ids, companyId) => this.prisma.salesQuotationHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    SALES_ORDER: (ids, companyId) => this.prisma.salesOrderHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    DELIVERY_NOTE: (ids, companyId) => this.prisma.deliveryNote.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    SUPPLIER_BILL: (ids, companyId) => this.prisma.supplierBillHeader.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    DAMAGED_STOCK: (ids, companyId) => this.prisma.damagedStock.findMany({ where: { id: { in: ids }, shop: { companyId } }, select: ID }),
    LEAD: (ids, companyId) => this.prisma.crmLead.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    TICKET: (ids, companyId) => this.prisma.crmComplaint.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
    DEAL: (ids, companyId) => this.prisma.crmDeal.findMany({ where: { id: { in: ids }, companyId }, select: ID }),
  };

  /** The ids among these comments' records that still exist. */
  private async existing(companyId: string, comments: CommentRef[]): Promise<Set<string>> {
    const ids = new Map<CommentedRecordType, string[]>();
    for (const { recordType, recordId } of comments) ids.set(recordType, [...(ids.get(recordType) ?? []), recordId]);
    const found = await Promise.all([...ids].map(([type, of]) => this.find[type](of, companyId)));
    return new Set(found.flat().map((row) => row.id));
  }

  private async unusedObjects(companyId: string, now: Date, total: CleanedUp): Promise<void> {
    await pages(
      (after) =>
        this.prisma.tenantStorageObject.findMany({
          where: { companyId, ...this.oldObjects(now), ...after },
          select: { id: true, objectKey: true },
          orderBy: { id: 'asc' },
          take: AT_ONCE,
        }),
      async (objects) => {
        const keys = objects.map((object) => object.objectKey);
        const [known, chats, forms] = await Promise.all([
          this.prisma.recordAttachment.findMany({ where: { companyId, storageKey: { in: keys } }, select: { storageKey: true } }),
          // The files of CRM chats are kept in the same storage.
          this.prisma.crmMessage.findMany({ where: { companyId, storageKey: { in: keys } }, select: { storageKey: true } }),
          // And those that came in through a form.
          this.prisma.crmSubmissionFile.findMany({ where: { companyId, storageKey: { in: keys } }, select: { storageKey: true } }),
        ]);
        const used = new Set([...known, ...chats, ...forms].map((file) => file.storageKey));
        for (const object of objects) if (!used.has(object.objectKey)) await this.remove(companyId, object.objectKey, total);
      },
    );
  }
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Page by page, always on from the last id: a row that cannot be dealt with must not come again and again. */
async function pages<Row extends { id: string }>(
  read: (after: { id?: { gt: string } }) => Promise<Row[]>,
  handle: (rows: Row[]) => Promise<void>,
): Promise<void> {
  let last: string | undefined;
  for (;;) {
    const rows = await read(last ? { id: { gt: last } } : {});
    if (!rows.length) return;
    last = rows[rows.length - 1].id;
    await handle(rows);
  }
}
