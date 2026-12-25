import { BadRequestException, Injectable } from '@nestjs/common';
import { DocumentSeriesRestart, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DocumentSeriesService } from '../document-series/document-series.service';

type NumbersWithConfig = {
  shopId: string;
  companyId: string;
  docType: string;
  prefix: string;
  date: Date;
  config: {
    startingNumber: number;
    padWidth: number;
    restartPeriod: DocumentSeriesRestart;
    shopScoped: boolean;
  };
  isTaken?: (number: string) => Promise<boolean>;
  count: number;
};

@Injectable()
export class DocumentNumberService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly series: DocumentSeriesService,
  ) {}

  /** Embed plant code in the prefix so globally-unique document numbers do not collide across shops. */
  shopScopedPrefix(shopNumber: string, basePrefix: string) {
    return this.series.shopScopedPrefix(shopNumber, basePrefix);
  }

  yearMonth(d: Date) {
    return this.series.sequenceBucket(d, DocumentSeriesRestart.MONTHLY);
  }

  async nextShopScopedNumber(
    tx: Prisma.TransactionClient,
    params: { shopId: string; docType: string; basePrefix: string; date: Date },
  ) {
    return this.nextConfiguredShopScopedNumber(tx, {
      shopId: params.shopId,
      docType: params.docType,
      date: params.date,
    });
  }

  async nextConfiguredShopScopedNumber(
    tx: Prisma.TransactionClient,
    params: { shopId: string; docType: string; date: Date },
  ) {
    const shop = await tx.shop.findUnique({
      where: { id: params.shopId },
      select: { shopNumber: true, companyId: true },
    });
    if (!shop?.companyId) {
      throw new BadRequestException(
        'Plant is not linked to a company. Open Settings → Plants and ensure the plant belongs to your organisation.',
      );
    }

    const config = await this.series.resolveEffectiveConfigInTx(
      tx,
      shop.companyId,
      params.shopId,
      params.docType,
    );
    const prefix = config.shopScoped
      ? this.shopScopedPrefix(shop.shopNumber, config.prefix)
      : this.series.sanitizePrefix(config.prefix);

    return this.nextNumberWithConfig(tx, {
      shopId: params.shopId,
      companyId: shop.companyId,
      docType: params.docType,
      prefix,
      date: params.date,
      config,
    });
  }

  async nextNumber(
    tx: Prisma.TransactionClient,
    params: { shopId: string; docType: string; prefix: string; date: Date },
  ) {
    const shop = await tx.shop.findUnique({
      where: { id: params.shopId },
      select: { companyId: true },
    });
    if (!shop?.companyId) {
      throw new BadRequestException(
        'Plant is not linked to a company. Open Settings → Plants and ensure the plant belongs to your organisation.',
      );
    }

    const config = await this.series.resolveEffectiveConfigInTx(
      tx,
      shop.companyId,
      params.shopId,
      params.docType,
    );

    return this.nextNumberWithConfig(tx, {
      shopId: params.shopId,
      companyId: shop.companyId,
      docType: params.docType,
      prefix: params.prefix || this.series.sanitizePrefix(config.prefix),
      date: params.date,
      config,
    });
  }

  /** `isTaken` skips numbers in use, for records whose number can also be typed by hand. */
  async nextConfiguredNumber(
    tx: Prisma.TransactionClient,
    params: { shopId: string; docType: string; date: Date; isTaken?: (number: string) => Promise<boolean> },
  ) {
    return (await this.nextConfiguredNumbers(tx, { ...params, count: 1 }))[0];
  }

  /** The next `count` numbers, for many records in one save. */
  async nextConfiguredNumbers(
    tx: Prisma.TransactionClient,
    params: { shopId: string; docType: string; date: Date; count: number; isTaken?: (number: string) => Promise<boolean> },
  ) {
    const shop = await tx.shop.findUnique({
      where: { id: params.shopId },
      select: { shopNumber: true, companyId: true },
    });
    if (!shop?.companyId) {
      throw new BadRequestException(
        'Plant is not linked to a company. Open Settings → Plants and ensure the plant belongs to your organisation.',
      );
    }

    const config = await this.series.resolveEffectiveConfigInTx(
      tx,
      shop.companyId,
      params.shopId,
      params.docType,
    );
    const prefix = config.shopScoped
      ? this.shopScopedPrefix(shop.shopNumber, config.prefix)
      : this.series.sanitizePrefix(config.prefix);

    return this.nextNumbersWithConfig(tx, {
      shopId: params.shopId,
      companyId: shop.companyId,
      docType: params.docType,
      prefix,
      date: params.date,
      config,
      isTaken: params.isTaken,
      count: params.count,
    });
  }

  private async nextNumberWithConfig(tx: Prisma.TransactionClient, params: Omit<NumbersWithConfig, 'count'>) {
    return (await this.nextNumbersWithConfig(tx, { ...params, count: 1 }))[0];
  }

  private async nextNumbersWithConfig(tx: Prisma.TransactionClient, params: NumbersWithConfig) {
    // Monthly, yearly and fiscal-year buckets follow the tenant's calendar.
    const calendar =
      params.config.restartPeriod === DocumentSeriesRestart.NONE
        ? {}
        : await this.series.seriesCalendar(tx, params.companyId);
    const bucket = this.series.sequenceBucket(params.date, params.config.restartPeriod, calendar);
    // A plant-scoped series (ST-<plant>-00001) counts per plant. A flat series
    // (SO-00001) counts per organisation, so two plants never issue the same
    // number; the counter is the highest value across the organisation's plants.
    const key = params.config.shopScoped
      ? `${params.docType}:${params.shopId}:${bucket}`
      : `${params.docType}:company:${params.companyId}:${bucket}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}::text))`;

    const existing = params.config.shopScoped
      ? await tx.documentSequence.findUnique({
          where: {
            docType_shopId_yearMonth: {
              docType: params.docType,
              shopId: params.shopId,
              yearMonth: bucket,
            },
          },
          select: { lastSeq: true },
        })
      : (
          await tx.documentSequence.aggregate({
            where: { docType: params.docType, yearMonth: bucket, shop: { companyId: params.companyId } },
            _max: { lastSeq: true },
          })
        )._max;

    const floor = Math.max(1, params.config.startingNumber);
    const format = (seq: number) => {
      const padded = String(seq).padStart(params.config.padWidth, '0');
      return params.config.restartPeriod === DocumentSeriesRestart.NONE
        ? `${params.prefix}-${padded}`
        : `${params.prefix}-${bucket}-${padded}`;
    };
    let lastSeq = Math.max(existing?.lastSeq ?? floor - 1, floor - 1);
    const numbers: string[] = [];
    while (numbers.length < params.count) {
      lastSeq += 1;
      if (!params.isTaken || !(await params.isTaken(format(lastSeq)))) numbers.push(format(lastSeq));
    }

    await tx.documentSequence.upsert({
      where: {
        docType_shopId_yearMonth: {
          docType: params.docType,
          shopId: params.shopId,
          yearMonth: bucket,
        },
      },
      create: {
        docType: params.docType,
        shopId: params.shopId,
        yearMonth: bucket,
        lastSeq,
      },
      update: { lastSeq },
    });

    return numbers;
  }
}
