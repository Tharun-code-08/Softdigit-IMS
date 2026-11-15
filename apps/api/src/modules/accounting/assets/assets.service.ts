import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetDepreciationStatus, AssetDisposalKind, AuditAction, DepreciationMethod, FixedAssetStatus, GlAccountType, GlRootType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { roundMoney } from '../../../common/utils/money';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { DocumentNumberService } from '../../stock/document-number.service';
import { billLineCost } from '../../supplier-bills/supplier-bill-lines';
import { assertBooksActive, assertBooksSetUp } from '../core/books-guards';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import { DocumentVoucherService, type VoucherLine } from '../posting/document-voucher.service';
import { reportCsvCell } from '../../reports/report-csv';
import { assetProblem, depreciationSchedule, fiscalYearOf, lifeEnd, wdvRate } from './asset-depreciation';
import { disposalFigures, disposalLines, partMonth } from './asset-disposal';
import type { DisposeFixedAssetDto, FixedAssetListQueryDto, SaveAssetCategoryDto, SaveFixedAssetDto } from './dto/asset.dto';
import { blockYears, taxYears } from './income-tax-depreciation';

const SOURCE = 'ASSET_DEPRECIATION';
const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);

const accountRef = { select: { id: true, code: true, name: true } } as const;
const categoryInclude = { assetAccount: accountRef, accumulatedDepreciationAccount: accountRef, depreciationAccount: accountRef, _count: { select: { assets: true } } } satisfies Prisma.AssetCategoryInclude;
type CategoryRow = Prisma.AssetCategoryGetPayload<{ include: typeof categoryInclude }>;

const assetInclude = {
  category: { select: { id: true, name: true, assetAccountId: true, accumulatedDepreciationAccountId: true, depreciationAccountId: true } },
  shop: { select: { id: true, shopName: true } },
  supplierBillItem: { select: { id: true, header: { select: { id: true, billNumber: true } } } },
  disposalAccount: accountRef,
} satisfies Prisma.FixedAssetInclude;
type AssetRow = Prisma.FixedAssetGetPayload<{ include: typeof assetInclude }>;

export type DepreciationRun = { posted: number; amount: string; failed: { assetNumber: string; periodEnd: string; reason: string }[] };

/** Categories offered by "Add the usual categories": useful lives as in Schedule II of the Companies Act, straight line. */
const USUAL_CATEGORIES: { name: string; key: string; months: number; residualPercent: number; incomeTaxRate: number }[] = [
  { name: 'Buildings', key: 'buildings', months: 360, residualPercent: 5, incomeTaxRate: 10 },
  { name: 'Plant and Machinery', key: 'plants_machineries', months: 180, residualPercent: 5, incomeTaxRate: 15 },
  { name: 'Furniture and Fixtures', key: 'furniture_fixtures', months: 120, residualPercent: 5, incomeTaxRate: 10 },
  { name: 'Office Equipment', key: 'office_equipment', months: 60, residualPercent: 5, incomeTaxRate: 15 },
  { name: 'Computers and Electronic Equipment', key: 'electronic_equipment', months: 36, residualPercent: 5, incomeTaxRate: 40 },
  { name: 'Vehicles', key: 'vehicles', months: 96, residualPercent: 5, incomeTaxRate: 15 },
  { name: 'Software', key: 'software', months: 36, residualPercent: 0, incomeTaxRate: 40 },
];

/**
 * Fixed assets (accounting roadmap 7.1a): categories, the asset register, and depreciation in the books as the
 * Companies Act has it (useful life and residual value; straight line or written-down value), month by month.
 * - The register posts nothing for an asset's cost: that reaches the ledger through its supplier bill or journal
 *   (the reconciliation shows the register against the ledger).
 * - An active asset has a schedule of months; each is posted on its last day (Dr the category's depreciation expense
 *   for the asset's shop / Cr accumulated depreciation) by the nightly job or on demand.
 * - Cancelling an asset reverses what was posted and cancels the rest.
 */
@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
    private readonly numbers: DocumentNumberService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Categories

  async listCategories(companyId: string) {
    const rows = await this.prisma.assetCategory.findMany({ where: { companyId }, include: categoryInclude, orderBy: { name: 'asc' } });
    return rows.map(categoryView);
  }

  async createCategory(user: RequestUser, companyId: string, dto: SaveAssetCategoryDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      await this.checkCategoryAccounts(tx, companyId, dto);
      const created = await this.uniqueCategory(dto.name, () =>
        tx.assetCategory.create({ data: { companyId, ...categoryFields(dto), createdById: user.id }, include: categoryInclude }),
      );
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'ASSET_CATEGORY', entityId: created.id, newValues: { name: created.name } }, tx);
      return categoryView(created);
    });
  }

  /** Changes a category. Its accounts stay once it has assets in use: their depreciation was posted through them. */
  async updateCategory(user: RequestUser, companyId: string, id: string, dto: SaveAssetCategoryDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.assetCategory.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Asset category not found');
      const accountsChange =
        dto.assetAccountId !== current.assetAccountId || dto.accumulatedDepreciationAccountId !== current.accumulatedDepreciationAccountId || dto.depreciationAccountId !== current.depreciationAccountId;
      if (accountsChange) {
        const inUse = await tx.fixedAsset.count({ where: { categoryId: id, status: { notIn: [FixedAssetStatus.DRAFT, FixedAssetStatus.CANCELLED] } } });
        if (inUse) throw new ConflictException(`${current.name} has ${inUse} asset(s) in use; its accounts cannot change. Make another category instead.`);
      }
      await this.checkCategoryAccounts(tx, companyId, dto);
      const updated = await this.uniqueCategory(dto.name, () => tx.assetCategory.update({ where: { id }, data: { ...categoryFields(dto), updatedById: user.id }, include: categoryInclude }));
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'ASSET_CATEGORY', entityId: id, newValues: { name: updated.name, method: updated.method, usefulLifeMonths: updated.usefulLifeMonths } }, tx);
      return categoryView(updated);
    });
  }

  /** Adds the usual categories (buildings, machinery, furniture, equipment, computers, vehicles, software) not there yet. */
  async addUsualCategories(user: RequestUser, companyId: string) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const accounts = await tx.glAccount.findMany({
        where: { companyId, templateKey: { in: [...USUAL_CATEGORIES.map((c) => c.key), 'accumulated_depreciation', 'depreciation'] }, isGroup: false, isActive: true },
        select: { id: true, templateKey: true },
      });
      const byKey = new Map(accounts.map((a) => [a.templateKey!, a.id]));
      const accumulated = byKey.get('accumulated_depreciation');
      const expense = byKey.get('depreciation');
      if (!accumulated || !expense) throw new ConflictException('The chart has no Accumulated Depreciation or Depreciation account; add the categories by hand');
      const existing = new Set((await tx.assetCategory.findMany({ where: { companyId }, select: { name: true } })).map((c) => c.name.toLowerCase()));
      const rows = USUAL_CATEGORIES.filter((c) => byKey.has(c.key) && !existing.has(c.name.toLowerCase())).map((c) => ({
        companyId,
        name: c.name,
        assetAccountId: byKey.get(c.key)!,
        accumulatedDepreciationAccountId: accumulated,
        depreciationAccountId: expense,
        method: DepreciationMethod.STRAIGHT_LINE,
        usefulLifeMonths: c.months,
        residualPercent: new Prisma.Decimal(c.residualPercent),
        incomeTaxRate: new Prisma.Decimal(c.incomeTaxRate),
        createdById: user.id,
      }));
      if (rows.length) await tx.assetCategory.createMany({ data: rows });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'ASSET_CATEGORY', entityId: companyId, newValues: { added: rows.map((r) => r.name) } }, tx);
      return { added: rows.length };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The register

  async list(companyId: string, query: FixedAssetListQueryDto) {
    const rows = await this.prisma.fixedAsset.findMany({
      where: { companyId, ...(query.status ? { status: query.status } : {}), ...(query.categoryId ? { categoryId: query.categoryId } : {}) },
      include: { ...assetInclude, depreciation: { where: { status: AssetDepreciationStatus.PENDING }, orderBy: { periodStart: 'asc' }, take: 1 } },
      orderBy: [{ assetNumber: 'desc' }],
      take: 1000,
    });
    return rows.map((row) => ({ ...assetView(row), next: row.depreciation[0] ? lineView(row.depreciation[0]) : null }));
  }

  /** One asset with its depreciation month by month: as posted and pending, or for a draft as it would be. */
  async get(companyId: string, id: string) {
    const row = await this.prisma.fixedAsset.findFirst({ where: { id, companyId }, include: { ...assetInclude, depreciation: { orderBy: { periodStart: 'asc' } } } });
    if (!row) throw new NotFoundException('Fixed asset not found');
    const schedule =
      row.status === FixedAssetStatus.DRAFT
        ? this.scheduleFor(row, await this.fiscalYearStartMonth(companyId)).map((s) => ({ id: null, periodStart: iso(s.periodStart), periodEnd: iso(s.periodEnd), amount: s.amount.toFixed(2), status: 'PENDING' as const, note: null }))
        : row.depreciation.map(lineView);
    return { ...assetView(row), schedule };
  }

  /** Supplier bill lines charged to a category's fixed asset account (newest first), to register assets from. */
  async billLines(companyId: string, categoryId: string) {
    const category = await this.prisma.assetCategory.findFirst({ where: { id: categoryId, companyId }, select: { assetAccountId: true } });
    if (!category) throw new NotFoundException('Asset category not found');
    const items = await this.prisma.supplierBillItem.findMany({
      where: { accountId: category.assetAccountId, header: { shop: { companyId }, status: { not: SupplierBillStatus.VOID } } },
      select: {
        id: true,
        description: true,
        quantity: true,
        taxableValue: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        cessAmount: true,
        itcEligible: true,
        header: { select: { billNumber: true, billDate: true, shopId: true, fxRateUsed: true, supplier: { select: { supplierName: true } } } },
        _count: { select: { fixedAssets: true } },
      },
      orderBy: { header: { billDate: 'desc' } },
      take: 200,
    });
    return items.map((item) => ({
      id: item.id,
      billNumber: item.header.billNumber,
      billDate: iso(item.header.billDate),
      shopId: item.header.shopId,
      supplierName: item.header.supplier.supplierName,
      description: item.description,
      quantity: item.quantity.toString(),
      /** What the line put into the asset account, in the base currency: before GST, plus tax that cannot be claimed. */
      cost: roundMoney(billLineCost(item).mul(item.header.fxRateUsed ?? 1)).toFixed(2),
      assets: item._count.fixedAssets,
    }));
  }

  async create(user: RequestUser, companyId: string, dto: SaveFixedAssetDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const fields = await this.assetFields(tx, companyId, dto);
      const assetNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: dto.shopId, docType: 'FA', date: new Date() });
      const created = await tx.fixedAsset.create({ data: { companyId, assetNumber, ...fields, createdById: user.id }, include: assetInclude });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'FIXED_ASSET', entityId: created.id, newValues: { assetNumber, name: created.name, grossCost: created.grossCost.toFixed(2) } }, tx);
      return assetView(created);
    });
  }

  /** Changes a draft. An asset in use keeps its figures (its schedule was built from them): cancel it and enter it again. */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveFixedAssetDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.fixedAsset.findFirst({ where: { id, companyId }, select: { status: true } });
      if (!current) throw new NotFoundException('Fixed asset not found');
      if (current.status !== FixedAssetStatus.DRAFT) throw new ConflictException('Only a draft can be changed; an asset in use keeps the figures its depreciation was worked out from');
      const fields = await this.assetFields(tx, companyId, dto);
      const updated = await tx.fixedAsset.update({ where: { id }, data: { ...fields, updatedById: user.id }, include: assetInclude });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FIXED_ASSET', entityId: id, newValues: { name: updated.name, grossCost: updated.grossCost.toFixed(2) } }, tx);
      return assetView(updated);
    });
  }

  /** Puts a draft into use: its depreciation schedule is made, and its months post as they end. */
  async activate(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const settings = await assertBooksActive(tx, companyId);
        const asset = await tx.fixedAsset.findFirst({ where: { id, companyId }, include: assetInclude });
        if (!asset) throw new NotFoundException('Fixed asset not found');
        if (asset.status !== FixedAssetStatus.DRAFT) throw new ConflictException(`An asset that is ${asset.status.toLowerCase().replace('_', ' ')} cannot be put into use again`);
        if (settings.booksStartDate && asset.depreciationStartDate < settings.booksStartDate) {
          throw new BadRequestException(
            `The books start on ${iso(settings.booksStartDate)}: depreciate from that day, and enter what was charged before it as depreciation already charged`,
          );
        }
        const slices = this.scheduleFor(asset, settings.fiscalYearStartMonth);
        const moved = await tx.fixedAsset.updateMany({
          where: { id, status: FixedAssetStatus.DRAFT },
          data: { status: slices.length ? FixedAssetStatus.ACTIVE : FixedAssetStatus.FULLY_DEPRECIATED, activatedAt: new Date(), updatedById: user.id },
        });
        if (moved.count !== 1) throw new ConflictException('The asset changed meanwhile; refresh and retry');
        if (slices.length) {
          await tx.assetDepreciationLine.createMany({ data: slices.map((s) => ({ assetId: id, companyId, periodStart: s.periodStart, periodEnd: s.periodEnd, amount: s.amount })) });
        }
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FIXED_ASSET', entityId: id, newValues: { status: 'ACTIVE', months: slices.length } }, tx);
        return assetView(await tx.fixedAsset.findUniqueOrThrow({ where: { id }, include: assetInclude }));
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  /** Takes an asset entered by mistake out of the register: its posted depreciation is reversed (dated today), the rest cancelled. */
  async cancel(user: RequestUser, companyId: string, id: string, reason: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const asset = await tx.fixedAsset.findFirst({ where: { id, companyId }, include: { ...assetInclude, depreciation: true } });
          if (!asset) throw new NotFoundException('Fixed asset not found');
          if (asset.status !== FixedAssetStatus.ACTIVE && asset.status !== FixedAssetStatus.FULLY_DEPRECIATED) {
            throw new ConflictException(asset.status === FixedAssetStatus.DRAFT ? 'A draft is deleted, not cancelled' : `The asset is already ${asset.status.toLowerCase()}`);
          }
          for (const line of asset.depreciation) {
            if (line.status === AssetDepreciationStatus.POSTED) {
              await this.vouchers.reverseOrMirror(tx, {
                shopId: asset.shopId,
                sourceType: SOURCE,
                sourceId: line.id,
                originalEvent: 'POST',
                event: 'REVERSE',
                reference: asset.assetNumber,
                description: `Depreciation reversed: ${asset.assetNumber} cancelled`,
                createdById: user.id,
                lines: depreciationLines(asset, line.amount),
              });
              await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { status: AssetDepreciationStatus.REVERSED } });
            } else if (line.status === AssetDepreciationStatus.PENDING) {
              await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { status: AssetDepreciationStatus.CANCELLED } });
            }
          }
          const moved = await tx.fixedAsset.updateMany({
            where: { id, status: asset.status },
            data: { status: FixedAssetStatus.CANCELLED, accumulatedDepreciation: ZERO, cancelledAt: new Date(), cancelReason: reason.trim(), updatedById: user.id },
          });
          if (moved.count !== 1) throw new ConflictException('The asset changed meanwhile; refresh and retry');
          await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FIXED_ASSET', entityId: id, newValues: { status: 'CANCELLED', reason: reason.trim() } }, tx);
          return assetView(await tx.fixedAsset.findUniqueOrThrow({ where: { id }, include: assetInclude }));
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }

  async remove(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.fixedAsset.findFirst({ where: { id, companyId }, select: { assetNumber: true } });
      if (!current) throw new NotFoundException('Fixed asset not found');
      const deleted = await tx.fixedAsset.deleteMany({ where: { id, status: FixedAssetStatus.DRAFT } });
      if (deleted.count !== 1) throw new ConflictException('Only a draft can be deleted; cancel an asset in use instead');
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'FIXED_ASSET', entityId: id, oldValues: { assetNumber: current.assetNumber } }, tx);
      return { deleted: true };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Depreciation

  /** Posts every month that has ended by `upTo`, oldest first; a month that cannot post (a locked period) keeps its reason and is tried again next time. */
  async processDue(companyId: string, upTo: Date, userId: string | null): Promise<DepreciationRun> {
    const due = await this.prisma.assetDepreciationLine.findMany({
      where: { companyId, status: AssetDepreciationStatus.PENDING, periodEnd: { lte: upTo }, asset: { status: FixedAssetStatus.ACTIVE } },
      orderBy: [{ periodEnd: 'asc' }, { periodStart: 'asc' }],
      include: { asset: { include: assetInclude } },
      take: 5000,
    });
    let posted = 0;
    let amount = ZERO;
    const failed: DepreciationRun['failed'] = [];
    for (const line of due) {
      const asset = line.asset;
      try {
        const done = await this.prisma.$transaction(async (tx) => {
          if (!(await this.postLineInTx(tx, asset, line, userId))) return false;
          const left = await tx.assetDepreciationLine.count({ where: { assetId: asset.id, status: AssetDepreciationStatus.PENDING } });
          if (!left) await tx.fixedAsset.updateMany({ where: { id: asset.id, status: FixedAssetStatus.ACTIVE }, data: { status: FixedAssetStatus.FULLY_DEPRECIATED } });
          return true;
        });
        if (done) {
          posted += 1;
          amount = amount.add(line.amount);
        }
      } catch (error) {
        const readable = toLedgerHttpError(error);
        const reason = readable instanceof Error ? readable.message : String(readable);
        failed.push({ assetNumber: asset.assetNumber, periodEnd: iso(line.periodEnd), reason });
        await this.prisma.assetDepreciationLine.update({ where: { id: line.id }, data: { note: reason.slice(0, 500) } }).catch(() => undefined);
      }
    }
    if (failed.length) this.logger.warn(`Asset depreciation for company ${companyId}: ${failed.length} month(s) could not post`);
    return { posted, amount: amount.toFixed(2), failed };
  }

  /** Posts one pending month (dated its last day) in the caller's transaction; false when another run took it first. */
  private async postLineInTx(
    tx: Prisma.TransactionClient,
    asset: Pick<AssetRow, 'id' | 'shopId' | 'assetNumber' | 'name' | 'category'>,
    line: { id: string; periodStart: Date; periodEnd: Date; amount: Prisma.Decimal },
    userId: string | null,
  ): Promise<boolean> {
    // Claimed here, so a second run at the same moment skips it.
    const claimed = await tx.assetDepreciationLine.updateMany({ where: { id: line.id, status: AssetDepreciationStatus.PENDING }, data: { status: AssetDepreciationStatus.POSTED, postedAt: new Date(), note: null } });
    if (!claimed.count) return false;
    const result = await this.vouchers.post(tx, {
      shopId: asset.shopId,
      sourceType: SOURCE,
      sourceId: line.id,
      sourceEvent: 'POST',
      postingDate: line.periodEnd,
      reference: asset.assetNumber,
      description: `Depreciation of ${asset.assetNumber} ${asset.name}, ${iso(line.periodStart)} to ${iso(line.periodEnd)}`.slice(0, 500),
      createdById: userId,
      lines: depreciationLines(asset, line.amount),
    });
    if (!result) throw new BadRequestException('The books are not active');
    await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { voucherId: result.voucherId } });
    await tx.fixedAsset.update({ where: { id: asset.id }, data: { accumulatedDepreciation: { increment: line.amount } } });
    return true;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Disposal

  /**
   * Disposes of an asset in use: sold (what it fetched comes into a cash or bank account) or scrapped.
   * - Depreciation is charged up to the day: months ended by then post in full, the month of disposal by days, and
   *   the months after it never post.
   * - One voucher dated the day takes the cost out of the fixed asset account and its depreciation out of
   *   accumulated depreciation, brings in the proceeds, and puts the difference to Gain/Loss on Asset Disposal.
   */
  async dispose(user: RequestUser, companyId: string, id: string, dto: DisposeFixedAssetDto) {
    const today = await this.today(companyId);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await assertBooksActive(tx, companyId);
          const asset = await tx.fixedAsset.findFirst({ where: { id, companyId }, include: { ...assetInclude, depreciation: { orderBy: { periodStart: 'asc' } } } });
          if (!asset) throw new NotFoundException('Fixed asset not found');
          if (asset.status !== FixedAssetStatus.ACTIVE && asset.status !== FixedAssetStatus.FULLY_DEPRECIATED) {
            throw new ConflictException(`Only an asset in use can be disposed of; this one is ${asset.status.toLowerCase().replace('_', ' ')}`);
          }
          const on = dateOnly(dto.disposalDate);
          if (on > today) throw new BadRequestException('The day of disposal cannot be after today');
          if (on < asset.purchaseDate) throw new BadRequestException('It cannot be disposed of before it was bought');
          const lastPosted = asset.depreciation.filter((l) => l.status === AssetDepreciationStatus.POSTED).at(-1);
          if (lastPosted && on < lastPosted.periodEnd) {
            throw new BadRequestException(`Its depreciation is posted to ${iso(lastPosted.periodEnd)}; give that day or a later one`);
          }
          const sale = dto.kind === AssetDisposalKind.SALE;
          const proceeds = sale ? new Prisma.Decimal(dto.proceeds ?? 0) : ZERO;
          let proceedsAccountId: string | null = null;
          if (proceeds.gt(0)) {
            if (!dto.accountId) throw new BadRequestException('Choose the cash or bank account the proceeds came into');
            const account = await tx.glAccount.findFirst({ where: { id: dto.accountId, companyId }, select: { id: true, code: true, name: true, accountType: true, isGroup: true, isActive: true, isFrozen: true } });
            if (!account) throw new BadRequestException('Account not found in this company');
            if (account.isGroup || !account.isActive || account.isFrozen || (account.accountType !== GlAccountType.BANK && account.accountType !== GlAccountType.CASH)) {
              throw new BadRequestException(`${account.code} ${account.name} is not a cash or bank account that can be posted to`);
            }
            proceedsAccountId = account.id;
          }
          const gainLossAccount = await tx.glAccount.findFirst({ where: { companyId, templateKey: 'asset_disposal_gain_loss', isGroup: false, isActive: true }, select: { id: true } });
          if (!gainLossAccount) throw new ConflictException('The chart has no active Gain/Loss on Asset Disposal account (5221)');

          // Depreciation up to the day: whole months ended by then, the month of disposal by days, nothing after.
          let charged = ZERO;
          for (const line of asset.depreciation.filter((l) => l.status === AssetDepreciationStatus.PENDING)) {
            if (line.periodStart > on) {
              await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { status: AssetDepreciationStatus.CANCELLED } });
              continue;
            }
            const amount = partMonth(line, on);
            if (amount.lte(0)) {
              await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { status: AssetDepreciationStatus.CANCELLED } });
              continue;
            }
            const cut = line.periodEnd > on ? await tx.assetDepreciationLine.update({ where: { id: line.id }, data: { periodEnd: on, amount } }) : line;
            if (await this.postLineInTx(tx, asset, cut, user.id)) charged = charged.add(cut.amount);
          }

          const depreciated = asset.openingAccumulatedDepreciation.add(asset.accumulatedDepreciation).add(charged);
          const figures = disposalFigures({ grossCost: asset.grossCost, depreciated, proceeds });
          const accountOf = { ASSET: asset.category.assetAccountId, ACCUMULATED: asset.category.accumulatedDepreciationAccountId, PROCEEDS: proceedsAccountId, GAIN_LOSS: gainLossAccount.id } as const;
          const posted = await this.vouchers.post(tx, {
            shopId: asset.shopId,
            sourceType: 'ASSET_DISPOSAL',
            sourceId: asset.id,
            sourceEvent: 'POST',
            postingDate: on,
            reference: asset.assetNumber,
            description: `${asset.assetNumber} ${asset.name} ${sale ? 'sold' : 'scrapped'}${dto.remarks?.trim() ? `: ${dto.remarks.trim()}` : ''}`.slice(0, 500),
            createdById: user.id,
            lines: disposalLines({ grossCost: asset.grossCost, depreciated, proceeds }).map((l) => ({ accountId: accountOf[l.account]!, shopId: asset.shopId, amount: l.amount })),
          });
          if (!posted) throw new ConflictException('Activate the books first');
          const moved = await tx.fixedAsset.updateMany({
            where: { id, status: asset.status },
            data: {
              status: FixedAssetStatus.DISPOSED,
              disposalDate: on,
              disposalKind: dto.kind,
              disposalProceeds: proceeds,
              disposalGainLoss: figures.gainLoss,
              disposalAccountId: proceedsAccountId,
              disposalVoucherId: posted.voucherId,
              disposalRemarks: dto.remarks?.trim() || null,
              updatedById: user.id,
            },
          });
          if (moved.count !== 1) throw new ConflictException('The asset changed meanwhile; refresh and retry');
          await this.audit.logTenant(
            user,
            { action: AuditAction.UPDATE, entityType: 'FIXED_ASSET', entityId: id, newValues: { status: 'DISPOSED', kind: dto.kind, on: iso(on), proceeds: proceeds.toFixed(2), gainLoss: figures.gainLoss.toFixed(2) } },
            tx,
          );
          return assetView(await tx.fixedAsset.findUniqueOrThrow({ where: { id }, include: assetInclude }));
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Income Tax depreciation (a report only)

  /**
   * Income Tax depreciation for a fiscal year, per category as a block of assets at the category's Income Tax rate:
   * written down value on the block, worked forward from the year the books started. Nothing is posted for it: the
   * books carry depreciation as the Companies Act has it.
   */
  async incomeTaxDepreciation(companyId: string, fiscalYearId?: string) {
    const settings = await this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true, booksStartDate: true } });
    if (!settings) throw new ConflictException('Set up the books first');
    const today = await this.today(companyId);
    const asked = fiscalYearId
      ? await this.prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId }, select: { startDate: true } })
      : { startDate: fiscalYearOf(today, settings.fiscalYearStartMonth).start };
    if (!asked) throw new NotFoundException('Fiscal year not found');
    const first = fiscalYearOf(settings.booksStartDate ?? today, settings.fiscalYearStartMonth).start;
    if (asked.startDate < first) throw new BadRequestException('That year is before the books started');
    const years = taxYears(first, asked.startDate);
    const year = years[years.length - 1];

    const categories = await this.prisma.assetCategory.findMany({ where: { companyId }, select: { id: true, name: true, incomeTaxRate: true }, orderBy: { name: 'asc' } });
    const assets = await this.prisma.fixedAsset.findMany({
      where: { companyId, status: { in: [FixedAssetStatus.ACTIVE, FixedAssetStatus.FULLY_DEPRECIATED, FixedAssetStatus.DISPOSED] } },
      select: { categoryId: true, purchaseDate: true, grossCost: true, openingAccumulatedDepreciation: true, incomeTaxOpeningWdv: true, disposalDate: true, disposalProceeds: true },
    });
    const taxAssets = assets.map((a) => ({
      blockId: a.categoryId,
      purchaseDate: a.purchaseDate,
      grossCost: a.grossCost,
      openingWdv: a.incomeTaxOpeningWdv ?? a.grossCost.sub(a.openingAccumulatedDepreciation),
      disposalDate: a.disposalDate,
      disposalProceeds: a.disposalProceeds,
    }));
    const countOf = (categoryId: string) => assets.filter((a) => a.categoryId === categoryId).length;
    const blocks = categories
      .filter((c) => c.incomeTaxRate !== null && countOf(c.id) > 0)
      .map((c) => {
        const row = blockYears({ id: c.id, name: c.name, rate: c.incomeTaxRate! }, taxAssets, years).at(-1)!;
        return { category: { id: c.id, name: c.name }, rate: c.incomeTaxRate!, assets: countOf(c.id), ...row };
      });
    const total = (pick: (b: (typeof blocks)[number]) => Prisma.Decimal) => blocks.reduce((sum, b) => sum.add(pick(b)), ZERO).toFixed(2);
    return {
      year: { label: year.label, startDate: iso(year.start), endDate: iso(year.end) },
      firstYear: years[0].label,
      blocks: blocks.map((b) => ({
        category: b.category,
        rate: b.rate.toFixed(2),
        assets: b.assets,
        opening: b.opening.toFixed(2),
        additionsFull: b.additionsFull.toFixed(2),
        additionsHalf: b.additionsHalf.toFixed(2),
        proceeds: b.proceeds.toFixed(2),
        depreciation: b.depreciation.toFixed(2),
        closing: b.closing.toFixed(2),
        capitalGain: b.capitalGain.toFixed(2),
        capitalLoss: b.capitalLoss.toFixed(2),
      })),
      totals: {
        opening: total((b) => b.opening),
        additionsFull: total((b) => b.additionsFull),
        additionsHalf: total((b) => b.additionsHalf),
        proceeds: total((b) => b.proceeds),
        depreciation: total((b) => b.depreciation),
        closing: total((b) => b.closing),
      },
      /** Categories with assets but no Income Tax rate: left out until one is given. */
      withoutRate: categories.filter((c) => c.incomeTaxRate === null && countOf(c.id) > 0).map((c) => ({ id: c.id, name: c.name, assets: countOf(c.id) })),
    };
  }

  async incomeTaxDepreciationCsv(companyId: string, fiscalYearId?: string): Promise<{ filename: string; content: string }> {
    const report = await this.incomeTaxDepreciation(companyId, fiscalYearId);
    const header = ['Block', 'Rate %', 'Assets', 'Opening WDV', 'Additions, 180 days or more', 'Additions, under 180 days', 'Sold for', 'Depreciation', 'Closing WDV', 'Capital gain', 'Capital loss'];
    const rows = report.blocks.map((b) => [
      b.category.name,
      Number(b.rate),
      b.assets,
      Number(b.opening),
      Number(b.additionsFull),
      Number(b.additionsHalf),
      Number(b.proceeds),
      Number(b.depreciation),
      Number(b.closing),
      Number(b.capitalGain),
      Number(b.capitalLoss),
    ]);
    const content = `${[header, ...rows].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
    return { filename: `income-tax-depreciation-${report.year.label}.csv`, content };
  }

  /**
   * The register against the ledger, per account: the cost of the assets in use against the fixed asset accounts'
   * balances, and their depreciation (charged before, plus posted) against accumulated depreciation.
   */
  async reconciliation(companyId: string) {
    const rows = await this.prisma.$queryRaw<{ account_id: string; code: string; name: string; kind: string; register: Prisma.Decimal; ledger: Prisma.Decimal }[]>(Prisma.sql`
      WITH in_use AS (
        SELECT a.gross_cost, a.opening_accumulated_depreciation + a.accumulated_depreciation AS depreciation, c.asset_account_id, c.accumulated_depreciation_account_id
        FROM fixed_assets a JOIN asset_categories c ON c.id = a.category_id
        WHERE a.company_id = ${companyId}::uuid AND a.status::text IN ('ACTIVE', 'FULLY_DEPRECIATED')
      ), register AS (
        SELECT asset_account_id AS account_id, 'COST' AS kind, sum(gross_cost) AS amount FROM in_use GROUP BY 1
        UNION ALL
        SELECT accumulated_depreciation_account_id, 'DEPRECIATION', sum(depreciation) FROM in_use GROUP BY 1
      ), accounts AS (
        SELECT DISTINCT asset_account_id AS account_id, 'COST' AS kind FROM asset_categories WHERE company_id = ${companyId}::uuid
        UNION
        SELECT DISTINCT accumulated_depreciation_account_id, 'DEPRECIATION' FROM asset_categories WHERE company_id = ${companyId}::uuid
      )
      SELECT g.id::text AS account_id, g.code, g.name, x.kind,
             coalesce((SELECT sum(r.amount) FROM register r WHERE r.account_id = x.account_id AND r.kind = x.kind), 0) AS register,
             coalesce((SELECT CASE WHEN x.kind = 'COST' THEN sum(e.debit) - sum(e.credit) ELSE sum(e.credit) - sum(e.debit) END
                       FROM gl_entries e WHERE e.company_id = ${companyId}::uuid AND e.account_id = x.account_id), 0) AS ledger
      FROM accounts x JOIN gl_accounts g ON g.id = x.account_id
      ORDER BY x.kind, g.code`);
    return rows.map((r) => {
      const register = new Prisma.Decimal(r.register);
      const ledger = new Prisma.Decimal(r.ledger);
      return { account: { id: r.account_id, code: r.code, name: r.name }, kind: r.kind as 'COST' | 'DEPRECIATION', register: register.toFixed(2), ledger: ledger.toFixed(2), difference: register.sub(ledger).toFixed(2) };
    });
  }

  async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  // ---------------------------------------------------------------------------------------------------------------

  private scheduleFor(asset: Pick<AssetRow, 'method' | 'grossCost' | 'residualValue' | 'openingAccumulatedDepreciation' | 'depreciationStartDate' | 'usefulLifeMonths'>, fiscalYearStartMonth: number) {
    return depreciationSchedule({
      method: asset.method,
      grossCost: asset.grossCost,
      residualValue: asset.residualValue,
      openingAccumulated: asset.openingAccumulatedDepreciation,
      startDate: asset.depreciationStartDate,
      usefulLifeMonths: asset.usefulLifeMonths,
      fiscalYearStartMonth,
    });
  }

  private async fiscalYearStartMonth(companyId: string): Promise<number> {
    const settings = await this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } });
    return settings?.fiscalYearStartMonth ?? 4;
  }

  /** An asset's columns from what was given, with the category's defaults, checked. */
  private async assetFields(tx: Prisma.TransactionClient, companyId: string, dto: SaveFixedAssetDto) {
    const [category, shop] = await Promise.all([
      tx.assetCategory.findFirst({ where: { id: dto.categoryId, companyId } }),
      tx.shop.findFirst({ where: { id: dto.shopId, companyId }, select: { id: true } }),
    ]);
    if (!category) throw new BadRequestException('Asset category not found');
    if (!category.isActive) throw new BadRequestException(`${category.name} is not in use`);
    if (!shop) throw new BadRequestException('Shop not found in this company');
    const grossCost = new Prisma.Decimal(dto.grossCost);
    const residualValue = dto.residualValue === undefined ? roundMoney(grossCost.mul(category.residualPercent).div(100)) : new Prisma.Decimal(dto.residualValue);
    const method = dto.method ?? category.method;
    const usefulLifeMonths = dto.usefulLifeMonths ?? category.usefulLifeMonths;
    const openingAccumulatedDepreciation = new Prisma.Decimal(dto.openingAccumulatedDepreciation ?? 0);
    const purchaseDate = dateOnly(dto.purchaseDate);
    const depreciationStartDate = dto.depreciationStartDate ? dateOnly(dto.depreciationStartDate) : purchaseDate;
    if (depreciationStartDate < purchaseDate) throw new BadRequestException('It cannot be depreciated from before it was bought');
    const problem = assetProblem({ method, grossCost, residualValue, openingAccumulated: openingAccumulatedDepreciation, usefulLifeMonths });
    if (problem) throw new BadRequestException(problem);
    if (dto.supplierBillItemId) {
      const item = await tx.supplierBillItem.findFirst({
        where: { id: dto.supplierBillItemId, header: { shop: { companyId } } },
        select: { accountId: true, header: { select: { status: true, billNumber: true } } },
      });
      if (!item) throw new BadRequestException('Supplier bill line not found');
      if (item.header.status === SupplierBillStatus.VOID) throw new BadRequestException(`Bill ${item.header.billNumber} is void`);
      if (item.accountId !== category.assetAccountId) throw new BadRequestException(`That line of bill ${item.header.billNumber} is not charged to the category's fixed asset account`);
    }
    return {
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      categoryId: category.id,
      shopId: dto.shopId,
      purchaseDate,
      grossCost,
      residualValue,
      method,
      usefulLifeMonths,
      depreciationStartDate,
      openingAccumulatedDepreciation,
      supplierBillItemId: dto.supplierBillItemId ?? null,
      incomeTaxOpeningWdv: dto.incomeTaxOpeningWdv === undefined || dto.incomeTaxOpeningWdv === null ? null : new Prisma.Decimal(dto.incomeTaxOpeningWdv),
      remarks: dto.remarks?.trim() || null,
    };
  }

  /** The three accounts must be the company's, postable, and of the right kind. */
  private async checkCategoryAccounts(tx: Prisma.TransactionClient, companyId: string, dto: SaveAssetCategoryDto) {
    const ids = [dto.assetAccountId, dto.accumulatedDepreciationAccountId, dto.depreciationAccountId];
    const accounts = await tx.glAccount.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true } });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const need = (id: string, what: string, fits: (a: (typeof accounts)[number]) => boolean, kind: string) => {
      const account = byId.get(id);
      if (!account) throw new BadRequestException(`${what}: account not found in this company`);
      const label = `${account.code} ${account.name}`;
      if (account.isGroup) throw new BadRequestException(`${what}: ${label} is a group`);
      if (!account.isActive) throw new BadRequestException(`${what}: ${label} is inactive`);
      if (!fits(account)) throw new BadRequestException(`${what}: ${label} is not ${kind}`);
    };
    need(dto.assetAccountId, 'Asset account', (a) => a.accountType === GlAccountType.FIXED_ASSET, 'a fixed asset account');
    need(dto.accumulatedDepreciationAccountId, 'Accumulated depreciation', (a) => a.accountType === GlAccountType.ACCUMULATED_DEPRECIATION, 'an accumulated depreciation account');
    need(dto.depreciationAccountId, 'Depreciation expense', (a) => a.rootType === GlRootType.EXPENSE, 'an expense account');
  }

  private async uniqueCategory<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`There is already a category called ${name.trim()}`);
      throw error;
    }
  }
}

function categoryFields(dto: SaveAssetCategoryDto) {
  return {
    name: dto.name.trim(),
    assetAccountId: dto.assetAccountId,
    accumulatedDepreciationAccountId: dto.accumulatedDepreciationAccountId,
    depreciationAccountId: dto.depreciationAccountId,
    method: dto.method ?? DepreciationMethod.STRAIGHT_LINE,
    usefulLifeMonths: dto.usefulLifeMonths,
    residualPercent: new Prisma.Decimal(dto.residualPercent ?? 5),
    incomeTaxRate: dto.incomeTaxRate === undefined || dto.incomeTaxRate === null ? null : new Prisma.Decimal(dto.incomeTaxRate),
    isActive: dto.isActive ?? true,
  };
}

function categoryView(row: CategoryRow) {
  return {
    id: row.id,
    name: row.name,
    assetAccount: row.assetAccount,
    accumulatedDepreciationAccount: row.accumulatedDepreciationAccount,
    depreciationAccount: row.depreciationAccount,
    method: row.method,
    usefulLifeMonths: row.usefulLifeMonths,
    residualPercent: row.residualPercent.toFixed(2),
    incomeTaxRate: row.incomeTaxRate ? row.incomeTaxRate.toFixed(2) : null,
    isActive: row.isActive,
    assets: row._count.assets,
  };
}

/** Dr the category's depreciation expense for the asset's shop / Cr accumulated depreciation. */
function depreciationLines(asset: Pick<AssetRow, 'shopId' | 'category'>, amount: Prisma.Decimal): VoucherLine[] {
  return [
    { accountId: asset.category.depreciationAccountId, shopId: asset.shopId, amount },
    { accountId: asset.category.accumulatedDepreciationAccountId, shopId: asset.shopId, amount: amount.neg() },
  ];
}

function lineView(line: { id: string; periodStart: Date; periodEnd: Date; amount: Prisma.Decimal; status: AssetDepreciationStatus; note: string | null }) {
  return { id: line.id, periodStart: iso(line.periodStart), periodEnd: iso(line.periodEnd), amount: line.amount.toFixed(2), status: line.status, note: line.note };
}

function assetView(row: AssetRow) {
  const depreciated = row.openingAccumulatedDepreciation.add(row.accumulatedDepreciation);
  const rate = row.method === DepreciationMethod.WRITTEN_DOWN_VALUE ? wdvRate({ grossCost: row.grossCost, residualValue: row.residualValue, openingAccumulated: row.openingAccumulatedDepreciation, usefulLifeMonths: row.usefulLifeMonths }) : null;
  return {
    id: row.id,
    assetNumber: row.assetNumber,
    name: row.name,
    description: row.description,
    category: { id: row.category.id, name: row.category.name },
    shop: row.shop,
    purchaseDate: iso(row.purchaseDate),
    grossCost: row.grossCost.toFixed(2),
    residualValue: row.residualValue.toFixed(2),
    method: row.method,
    /** Written-down value: the yearly % worked out from the life and residual value. */
    wdvRatePercent: rate === null ? null : (rate * 100).toFixed(2),
    usefulLifeMonths: row.usefulLifeMonths,
    depreciationStartDate: iso(row.depreciationStartDate),
    depreciationEndDate: iso(lifeEnd(row.depreciationStartDate, row.usefulLifeMonths)),
    openingAccumulatedDepreciation: row.openingAccumulatedDepreciation.toFixed(2),
    accumulatedDepreciation: depreciated.toFixed(2),
    bookValue: row.grossCost.sub(depreciated).toFixed(2),
    bill: row.supplierBillItem ? { itemId: row.supplierBillItem.id, billId: row.supplierBillItem.header.id, billNumber: row.supplierBillItem.header.billNumber } : null,
    /** Income Tax written-down value brought forward, when given (else its book value at take-on is used). */
    incomeTaxOpeningWdv: row.incomeTaxOpeningWdv ? row.incomeTaxOpeningWdv.toFixed(2) : null,
    disposal: row.disposalDate
      ? {
          date: iso(row.disposalDate),
          kind: row.disposalKind,
          proceeds: (row.disposalProceeds ?? ZERO).toFixed(2),
          /** Positive: a gain over book value; negative: a loss. */
          gainLoss: (row.disposalGainLoss ?? ZERO).toFixed(2),
          account: row.disposalAccount,
          remarks: row.disposalRemarks,
        }
      : null,
    status: row.status,
    remarks: row.remarks,
    cancelReason: row.cancelReason,
    activatedAt: row.activatedAt,
  };
}
