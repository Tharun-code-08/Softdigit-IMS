import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DocumentSeriesRestart, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DOCUMENT_SERIES_MODULES,
  getBuiltInSeriesDefault,
  type DocumentSeriesModuleDef,
} from './document-series.constants';
import type { DocumentSeriesRowDto } from './dto/update-document-series.dto';
import {
  calendarDateIn,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  DEFAULT_TIME_ZONE,
  fiscalYearOf,
  isValidTimeZone,
} from '../../common/utils/business-date';

/** Where numbering buckets come from: the tenant's time zone and fiscal year start. */
export type SeriesCalendar = { timeZone?: string; fiscalYearStartMonth?: number };

export type ResolvedDocumentSeriesConfig = {
  docType: string;
  moduleLabel: string;
  prefix: string;
  startingNumber: number;
  padWidth: number;
  restartPeriod: DocumentSeriesRestart;
  shopScoped: boolean;
  enabled: boolean;
  useCategoryPrefix: boolean;
  isOverride: boolean;
};

export type DocumentSeriesListRow = ResolvedDocumentSeriesConfig & {
  preview: string;
  currentSequence: number | null;
  sequenceBucket: string;
};

@Injectable()
export class DocumentSeriesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireCompanyId(user: RequestUser): string {
    if (!user.companyId) {
      throw new BadRequestException('Company context is required');
    }
    return user.companyId;
  }

  /**
   * The numbering bucket a document dated `date` falls in. Months and years
   * are the tenant's own calendar (its time zone), so a document made at
   * 02:00 IST on the 1st is numbered in the new month, not the previous one.
   * FISCAL_YEAR restarts with the financial year, e.g. "2026-27".
   */
  sequenceBucket(date: Date, restartPeriod: DocumentSeriesRestart, calendar: SeriesCalendar = {}): string {
    const local = calendarDateIn(date, calendar.timeZone ?? DEFAULT_TIME_ZONE);
    const m = String(local.month).padStart(2, '0');
    if (restartPeriod === DocumentSeriesRestart.MONTHLY) return `${local.year}${m}`;
    if (restartPeriod === DocumentSeriesRestart.YEARLY) return `${local.year}`;
    if (restartPeriod === DocumentSeriesRestart.FISCAL_YEAR) {
      return fiscalYearOf(local, calendar.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH).label;
    }
    return '000000';
  }

  /** The tenant's calendar for numbering: its time zone (fiscal year start comes with accounting settings). */
  async seriesCalendar(db: Prisma.TransactionClient | PrismaService, companyId: string): Promise<SeriesCalendar> {
    const settings = await db.tenantRegionalSettings.findUnique({
      where: { companyId },
      select: { timeZone: true },
    });
    return { timeZone: isValidTimeZone(settings?.timeZone) ? settings!.timeZone : DEFAULT_TIME_ZONE };
  }

  sanitizePrefix(prefix: string) {
    return prefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  }

  shopScopedPrefix(shopNumber: string, basePrefix: string) {
    const safe = shopNumber.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'GEN';
    return `${this.sanitizePrefix(basePrefix)}-${safe}`;
  }

  buildPreview(
    config: ResolvedDocumentSeriesConfig,
    shopNumber = 'HQ001',
    date = new Date(),
    calendar: SeriesCalendar = {},
  ): string {
    const prefix = config.shopScoped
      ? this.shopScopedPrefix(shopNumber, config.prefix)
      : this.sanitizePrefix(config.prefix);
    const bucket = this.sequenceBucket(date, config.restartPeriod, calendar);
    const padded = String(config.startingNumber).padStart(config.padWidth, '0');
    if (config.restartPeriod === DocumentSeriesRestart.NONE) {
      return `${prefix}-${padded}`;
    }
    return `${prefix}-${bucket}-${padded}`;
  }

  private toResolved(
    moduleDef: DocumentSeriesModuleDef,
    row?: {
      prefix: string;
      startingNumber: number;
      padWidth: number;
      restartPeriod: DocumentSeriesRestart;
      shopScoped: boolean;
      enabled: boolean;
      useCategoryPrefix: boolean;
    } | null,
    isOverride = false,
  ): ResolvedDocumentSeriesConfig {
    return {
      docType: moduleDef.docType,
      moduleLabel: moduleDef.moduleLabel,
      prefix: row?.prefix ?? moduleDef.defaultPrefix,
      startingNumber: row?.startingNumber ?? moduleDef.defaultStartingNumber,
      padWidth: row?.padWidth ?? moduleDef.defaultPadWidth,
      restartPeriod: row?.restartPeriod ?? moduleDef.defaultRestartPeriod,
      // Fixed per document type, not a setting: stock transfer numbers carry the
      // plant code because they have no plant-level uniqueness to fall back on.
      shopScoped: moduleDef.shopScoped,
      enabled: row?.enabled ?? true,
      useCategoryPrefix: row?.useCategoryPrefix ?? moduleDef.defaultUseCategoryPrefix ?? false,
      isOverride,
    };
  }

  async ensureCompanyDefaults(companyId: string, userId?: string) {
    const existing = await this.prisma.documentSeriesConfig.findMany({
      where: { companyId, shopId: null },
      select: { docType: true },
    });
    const existingTypes = new Set(existing.map((row) => row.docType));
    const missing = DOCUMENT_SERIES_MODULES.filter((module) => !existingTypes.has(module.docType));
    if (missing.length === 0) return;

    await this.prisma.documentSeriesConfig.createMany({
      data: missing.map((module) => ({
        companyId,
        shopId: null,
        docType: module.docType,
        moduleLabel: module.moduleLabel,
        prefix: module.defaultPrefix,
        startingNumber: module.defaultStartingNumber,
        padWidth: module.defaultPadWidth,
        restartPeriod: module.defaultRestartPeriod,
        shopScoped: module.shopScoped,
        enabled: true,
        useCategoryPrefix: module.defaultUseCategoryPrefix ?? false,
        createdById: userId ?? null,
        updatedById: userId ?? null,
      })),
    });
  }

  async resolveEffectiveConfig(
    companyId: string,
    shopId: string,
    docType: string,
  ): Promise<ResolvedDocumentSeriesConfig> {
    const moduleDef = getBuiltInSeriesDefault(docType);
    if (!moduleDef) {
      throw new BadRequestException(`Unsupported document type: ${docType}`);
    }

    await this.ensureCompanyDefaults(companyId);

    const [companyRow, shopRow] = await Promise.all([
      this.prisma.documentSeriesConfig.findFirst({
        where: { companyId, shopId: null, docType },
      }),
      this.prisma.documentSeriesConfig.findFirst({
        where: { companyId, shopId, docType },
      }),
    ]);

    if (shopRow) {
      return this.toResolved(moduleDef, shopRow, true);
    }
    return this.toResolved(moduleDef, companyRow, false);
  }

  async resolveEffectiveConfigInTx(
    tx: Prisma.TransactionClient,
    companyId: string,
    shopId: string,
    docType: string,
  ): Promise<ResolvedDocumentSeriesConfig> {
    const moduleDef = getBuiltInSeriesDefault(docType);
    if (!moduleDef) {
      throw new BadRequestException(`Unsupported document type: ${docType}`);
    }

    const existingCompany = await tx.documentSeriesConfig.findFirst({
      where: { companyId, shopId: null, docType },
    });
    if (!existingCompany) {
      await tx.documentSeriesConfig.create({
        data: {
          companyId,
          shopId: null,
          docType: moduleDef.docType,
          moduleLabel: moduleDef.moduleLabel,
          prefix: moduleDef.defaultPrefix,
          startingNumber: moduleDef.defaultStartingNumber,
          padWidth: moduleDef.defaultPadWidth,
          restartPeriod: moduleDef.defaultRestartPeriod,
          shopScoped: moduleDef.shopScoped,
          enabled: true,
          useCategoryPrefix: moduleDef.defaultUseCategoryPrefix ?? false,
        },
      });
    }

    const [companyRow, shopRow] = await Promise.all([
      tx.documentSeriesConfig.findFirst({
        where: { companyId, shopId: null, docType },
      }),
      tx.documentSeriesConfig.findFirst({
        where: { companyId, shopId, docType },
      }),
    ]);

    if (shopRow) {
      return this.toResolved(moduleDef, shopRow, true);
    }
    return this.toResolved(moduleDef, companyRow, false);
  }

  private async resolvePreviewShop(companyId: string, shopId?: string | null) {
    if (shopId) {
      const shop = await this.prisma.shop.findFirst({
        where: { id: shopId, companyId },
        select: { shopNumber: true },
      });
      if (shop) return shop.shopNumber;
    }
    const firstShop = await this.prisma.shop.findFirst({
      where: { companyId, isActive: true },
      orderBy: { shopNumber: 'asc' },
      select: { shopNumber: true },
    });
    return firstShop?.shopNumber ?? 'HQ001';
  }

  /** The last number used of each series in its current period, for one shop: one query for all of them. */
  private async currentSequences(shopId: string, series: Array<{ docType: string; bucket: string }>): Promise<Map<string, number>> {
    if (!series.length) return new Map();
    const rows = await this.prisma.documentSequence.findMany({
      where: { shopId, OR: series.map(({ docType, bucket }) => ({ docType, yearMonth: bucket })) },
      select: { docType: true, lastSeq: true },
    });
    return new Map(rows.map((row) => [row.docType, row.lastSeq]));
  }

  async listEffective(user: RequestUser, shopId?: string | null): Promise<DocumentSeriesListRow[]> {
    const companyId = this.requireCompanyId(user);
    await this.ensureCompanyDefaults(companyId, user.id);

    if (shopId) {
      const shop = await this.prisma.shop.findFirst({
        where: { id: shopId, companyId },
        select: { id: true },
      });
      if (!shop) throw new NotFoundException('Shop not found');
    }

    const where: Prisma.DocumentSeriesConfigWhereInput = shopId
      ? { companyId, OR: [{ shopId: null }, { shopId }] }
      : { companyId, shopId: null };

    const rows = await this.prisma.documentSeriesConfig.findMany({ where });
    const companyByType = new Map(
      rows.filter((row) => row.shopId === null).map((row) => [row.docType, row]),
    );
    const shopByType = new Map(
      rows.filter((row) => row.shopId !== null).map((row) => [row.docType, row]),
    );

    const previewShopNumber = await this.resolvePreviewShop(companyId, shopId);
    const previewShopId =
      shopId ??
      (
        await this.prisma.shop.findFirst({
          where: { companyId, isActive: true },
          orderBy: { shopNumber: 'asc' },
          select: { id: true },
        })
      )?.id;

    const now = new Date();
    const calendar = await this.seriesCalendar(this.prisma, companyId);
    const series = DOCUMENT_SERIES_MODULES.map((moduleDef) => {
        const sourceRow = shopId
          ? shopByType.get(moduleDef.docType) ?? companyByType.get(moduleDef.docType)
          : companyByType.get(moduleDef.docType);
        const resolved = this.toResolved(
          moduleDef,
          sourceRow ?? null,
          Boolean(shopId && shopByType.has(moduleDef.docType)),
        );
        return { resolved, bucket: this.sequenceBucket(now, resolved.restartPeriod, calendar) };
    });
    const sequences = previewShopId
      ? await this.currentSequences(previewShopId, series.filter(({ resolved }) => resolved.docType !== 'PRD').map(({ resolved, bucket }) => ({ docType: resolved.docType, bucket })))
      : new Map<string, number>();
    return series.map(({ resolved, bucket }) => ({
      ...resolved,
      preview: this.buildPreview(resolved, previewShopNumber, now, calendar),
      currentSequence: sequences.get(resolved.docType) ?? null,
      sequenceBucket: bucket,
    }));
  }

  private normalizeRowInput(row: DocumentSeriesRowDto, moduleDef: DocumentSeriesModuleDef) {
    return {
      prefix: row.prefix ? this.sanitizePrefix(row.prefix) : moduleDef.defaultPrefix,
      startingNumber: row.startingNumber ?? moduleDef.defaultStartingNumber,
      padWidth: row.padWidth ?? moduleDef.defaultPadWidth,
      // The restart period is not editable; keep the series' own (JV restarts
      // each fiscal year) rather than resetting it to NONE on save.
      restartPeriod: moduleDef.defaultRestartPeriod,
      shopScoped: moduleDef.shopScoped,
      enabled: row.enabled ?? true,
      useCategoryPrefix: row.useCategoryPrefix ?? moduleDef.defaultUseCategoryPrefix ?? false,
    };
  }

  private async upsertCompanyRow(
    companyId: string,
    userId: string,
    row: DocumentSeriesRowDto,
    moduleDef: DocumentSeriesModuleDef,
    idByType: Map<string, string>,
  ) {
    const data = this.normalizeRowInput(row, moduleDef);
    const existing = idByType.get(row.docType);
    if (existing) {
      await this.prisma.documentSeriesConfig.update({
        where: { id: existing },
        data: {
          ...data,
          moduleLabel: moduleDef.moduleLabel,
          updatedById: userId,
        },
      });
      return;
    }
    const created = await this.prisma.documentSeriesConfig.create({
      data: {
        companyId,
        shopId: null,
        docType: row.docType,
        moduleLabel: moduleDef.moduleLabel,
        ...data,
        createdById: userId,
        updatedById: userId,
      },
    });
    idByType.set(row.docType, created.id);
  }

  /** The stored series rows of the company (shopId null) or of one shop, by document type. */
  private async configIds(companyId: string, shopId: string | null, rows: DocumentSeriesRowDto[]): Promise<Map<string, string>> {
    const existing = await this.prisma.documentSeriesConfig.findMany({
      where: { companyId, shopId, docType: { in: rows.map((row) => row.docType) } },
      select: { id: true, docType: true },
    });
    return new Map(existing.map((row) => [row.docType, row.id]));
  }

  async updateCompanyDefaults(user: RequestUser, rows: DocumentSeriesRowDto[]) {
    const companyId = this.requireCompanyId(user);
    await this.ensureCompanyDefaults(companyId, user.id);

    const idByType = await this.configIds(companyId, null, rows);
    for (const row of rows) {
      const moduleDef = getBuiltInSeriesDefault(row.docType);
      if (!moduleDef) {
        throw new BadRequestException(`Unsupported document type: ${row.docType}`);
      }
      await this.upsertCompanyRow(companyId, user.id, row, moduleDef, idByType);
    }

    return this.listEffective(user, null);
  }

  async updateShopOverrides(user: RequestUser, shopId: string, rows: DocumentSeriesRowDto[]) {
    const companyId = this.requireCompanyId(user);
    const shop = await this.prisma.shop.findFirst({
      where: { id: shopId, companyId },
      select: { id: true },
    });
    if (!shop) throw new NotFoundException('Shop not found');
    await this.ensureCompanyDefaults(companyId, user.id);

    const idByType = await this.configIds(companyId, shopId, rows);
    for (const row of rows) {
      const moduleDef = getBuiltInSeriesDefault(row.docType);
      if (!moduleDef) {
        throw new BadRequestException(`Unsupported document type: ${row.docType}`);
      }
      const data = this.normalizeRowInput(row, moduleDef);
      const existing = idByType.get(row.docType);
      if (existing) {
        await this.prisma.documentSeriesConfig.update({
          where: { id: existing },
          data: {
            ...data,
            moduleLabel: moduleDef.moduleLabel,
            updatedById: user.id,
          },
        });
      } else {
        const created = await this.prisma.documentSeriesConfig.create({
          data: {
            companyId,
            shopId,
            docType: row.docType,
            moduleLabel: moduleDef.moduleLabel,
            ...data,
            createdById: user.id,
            updatedById: user.id,
          },
        });
        idByType.set(row.docType, created.id);
      }
    }

    return this.listEffective(user, shopId);
  }

  async deleteShopOverride(user: RequestUser, shopId: string, docType: string) {
    const companyId = this.requireCompanyId(user);
    const existing = await this.prisma.documentSeriesConfig.findFirst({
      where: { companyId, shopId, docType },
    });
    if (!existing) throw new NotFoundException('Shop override not found');
    await this.prisma.documentSeriesConfig.delete({ where: { id: existing.id } });
    return this.listEffective(user, shopId);
  }
}
