import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlRootType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp } from '../core/books-guards';
import { computeTds, STANDARD_TDS_SECTIONS, supplierPan } from './tds';

const ZERO = new Prisma.Decimal(0);

export type TdsSectionInput = {
  code: string;
  name: string;
  rateIndividual: number;
  rateOther: number;
  rateNoPan: number;
  singleThreshold?: number | null;
  annualThreshold?: number | null;
  onExcessOnly?: boolean;
  accountId?: string | null;
  isActive?: boolean;
};

export type TdsCertificateInput = {
  supplierId: string;
  sectionId: string;
  certificateNumber: string;
  rate: number;
  limitAmount: number;
  validFrom: string;
  validTo: string;
};

/** The standard sections (194C, 194J, 194H, 194I, 194Q) a company does not have yet. Safe to run again. */
export async function seedTdsSectionsInTx(tx: Prisma.TransactionClient, companyId: string, actorId: string | null): Promise<number> {
  let created = 0;
  for (const section of STANDARD_TDS_SECTIONS) {
    if (await tx.tdsSection.findUnique({ where: { companyId_code: { companyId, code: section.code } }, select: { id: true } })) continue;
    await tx.tdsSection.create({ data: { companyId, ...section, createdById: actorId } });
    created++;
  }
  return created;
}

/** The fiscal year a date falls in: the company's, else April to March. */
async function fiscalYearRange(tx: Prisma.TransactionClient, companyId: string, date: Date): Promise<{ start: Date; end: Date }> {
  const year = await tx.fiscalYear.findFirst({ where: { companyId, startDate: { lte: date }, endDate: { gte: date } }, select: { startDate: true, endDate: true } });
  if (year) return { start: year.startDate, end: year.endDate };
  const startYear = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return { start: new Date(Date.UTC(startYear, 3, 1)), end: new Date(Date.UTC(startYear + 1, 2, 31)) };
}

export type BillTds = {
  sectionId: string;
  sectionCode: string;
  certificateId: string | null;
  base: Prisma.Decimal;
  rate: Prisma.Decimal;
  amount: Prisma.Decimal;
  /** The TDS Payable account the section posts to (else the default one). */
  accountId: string | null;
  note: string;
};

/**
 * The TDS a supplier bill deducts: under the section given (else the supplier's), on the bill's value before GST,
 * with the supplier's other live bills under the section this fiscal year counting towards the thresholds, and a
 * lower deduction certificate valid on the bill date applying within its limit. None when no section applies.
 * Bills of one supplier are worked out one at a time, so two at once cannot both miss the threshold.
 */
export async function billTds(
  tx: Prisma.TransactionClient,
  args: {
    companyId: string;
    supplier: { id: string; vatNumber?: string | null; taxId?: string | null; tdsSectionId?: string | null };
    sectionId?: string | null;
    skip?: boolean;
    billDate: Date;
    base: Prisma.Decimal;
  },
): Promise<BillTds | null> {
  if (args.skip) return null;
  const sectionId = args.sectionId ?? args.supplier.tdsSectionId;
  if (!sectionId) return null;
  const section = await tx.tdsSection.findFirst({ where: { id: sectionId, companyId: args.companyId } });
  if (!section) throw new BadRequestException('TDS section not found');
  if (!section.isActive) {
    if (args.sectionId) throw new BadRequestException(`TDS section ${section.code} is switched off`);
    return null;
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tds:' + args.supplier.id}::text))`;

  const year = await fiscalYearRange(tx, args.companyId, args.billDate);
  const live = { supplierId: args.supplier.id, tdsSectionId: section.id, status: { not: SupplierBillStatus.VOID } };
  const prior = await tx.supplierBillHeader.aggregate({
    where: { ...live, billDate: { gte: year.start, lte: year.end } },
    _sum: { tdsBase: true, tdsAmount: true },
  });
  const certificate = await tx.lowerDeductionCertificate.findFirst({
    where: { companyId: args.companyId, supplierId: args.supplier.id, sectionId: section.id, validFrom: { lte: args.billDate }, validTo: { gte: args.billDate } },
    orderBy: { validFrom: 'desc' },
  });
  let remaining = ZERO;
  if (certificate) {
    const used = await tx.supplierBillHeader.aggregate({ where: { ...live, tdsCertificateId: certificate.id }, _sum: { tdsBase: true } });
    remaining = Prisma.Decimal.max(ZERO, certificate.limitAmount.sub(used._sum.tdsBase ?? ZERO));
  }
  const result = computeTds(section, {
    pan: supplierPan(args.supplier),
    base: args.base,
    priorBase: prior._sum.tdsBase ?? ZERO,
    priorTds: prior._sum.tdsAmount ?? ZERO,
    certificate: certificate ? { rate: certificate.rate, remaining } : null,
  });
  return {
    sectionId: section.id,
    sectionCode: section.code,
    certificateId: result.certificateUsed && certificate ? certificate.id : null,
    base: args.base,
    rate: result.rate,
    amount: result.amount,
    accountId: section.accountId,
    note: result.note,
  };
}

/** TDS masters: the sections deducted under, and suppliers' lower deduction certificates. */
@Injectable()
export class TdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async overview(companyId: string) {
    const [sections, certificates] = await Promise.all([
      this.prisma.tdsSection.findMany({ where: { companyId }, orderBy: { code: 'asc' }, include: { account: { select: { id: true, code: true, name: true } } } }),
      this.prisma.lowerDeductionCertificate.findMany({
        where: { companyId },
        orderBy: [{ validTo: 'desc' }, { certificateNumber: 'asc' }],
        include: { supplier: { select: { id: true, supplierName: true } }, section: { select: { id: true, code: true } } },
      }),
    ]);
    // How much of each certificate's limit live bills have used.
    const used = certificates.length
      ? await this.prisma.supplierBillHeader.groupBy({
          by: ['tdsCertificateId'],
          where: { tdsCertificateId: { in: certificates.map((c) => c.id) }, status: { not: SupplierBillStatus.VOID } },
          _sum: { tdsBase: true },
        })
      : [];
    const usedOf = new Map(used.map((u) => [u.tdsCertificateId, u._sum.tdsBase ?? ZERO]));
    return { sections, certificates: certificates.map((c) => ({ ...c, usedAmount: usedOf.get(c.id) ?? ZERO })) };
  }

  async seedDefaults(user: RequestUser, companyId: string) {
    const created = await this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      return seedTdsSectionsInTx(tx, companyId, user.id);
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_SECTION', entityId: companyId, newValues: { created } });
    return { created };
  }

  private async assertAccount(companyId: string, accountId: string | null | undefined) {
    if (!accountId) return;
    const account = await this.prisma.glAccount.findFirst({ where: { id: accountId, companyId }, select: { name: true, rootType: true, isGroup: true, isActive: true } });
    if (!account) throw new BadRequestException('Account not found');
    if (account.isGroup || !account.isActive || account.rootType !== GlRootType.LIABILITY) {
      throw new BadRequestException(`TDS is paid over from a liability account; ${account.name} cannot take it`);
    }
  }

  private assertRates(input: Partial<TdsSectionInput>) {
    for (const key of ['rateIndividual', 'rateOther', 'rateNoPan'] as const) {
      const rate = input[key];
      if (rate !== undefined && (rate < 0 || rate > 100)) throw new BadRequestException('A TDS rate is between 0% and 100%');
    }
  }

  async createSection(user: RequestUser, companyId: string, dto: TdsSectionInput) {
    this.assertRates(dto);
    await this.assertAccount(companyId, dto.accountId);
    const code = dto.code.trim();
    if (await this.prisma.tdsSection.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } })) {
      throw new ConflictException(`Section ${code} already exists`);
    }
    const section = await this.prisma.tdsSection.create({
      data: {
        companyId,
        code,
        name: dto.name.trim(),
        rateIndividual: dto.rateIndividual,
        rateOther: dto.rateOther,
        rateNoPan: dto.rateNoPan,
        singleThreshold: dto.singleThreshold ?? null,
        annualThreshold: dto.annualThreshold ?? null,
        onExcessOnly: dto.onExcessOnly ?? false,
        accountId: dto.accountId ?? null,
        isActive: dto.isActive ?? true,
        createdById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_SECTION', entityId: section.id, newValues: { code: section.code } });
    return section;
  }

  async updateSection(user: RequestUser, companyId: string, id: string, dto: Partial<TdsSectionInput>) {
    const existing = await this.prisma.tdsSection.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('TDS section not found');
    this.assertRates(dto);
    await this.assertAccount(companyId, dto.accountId);
    // Bills keep the TDS they deducted; a change applies to bills from now on.
    const section = await this.prisma.tdsSection.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        rateIndividual: dto.rateIndividual,
        rateOther: dto.rateOther,
        rateNoPan: dto.rateNoPan,
        singleThreshold: dto.singleThreshold === undefined ? undefined : dto.singleThreshold,
        annualThreshold: dto.annualThreshold === undefined ? undefined : dto.annualThreshold,
        onExcessOnly: dto.onExcessOnly,
        accountId: dto.accountId === undefined ? undefined : dto.accountId,
        isActive: dto.isActive,
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_SECTION', entityId: id, oldValues: { code: existing.code }, newValues: { ...dto } as Prisma.InputJsonObject });
    return section;
  }

  private async assertCertificate(companyId: string, dto: Partial<TdsCertificateInput>) {
    if (dto.supplierId && !(await this.prisma.supplier.findFirst({ where: { id: dto.supplierId, companyId }, select: { id: true } }))) {
      throw new BadRequestException('Supplier not found');
    }
    if (dto.sectionId && !(await this.prisma.tdsSection.findFirst({ where: { id: dto.sectionId, companyId }, select: { id: true } }))) {
      throw new BadRequestException('TDS section not found');
    }
    if (dto.rate !== undefined && (dto.rate < 0 || dto.rate > 100)) throw new BadRequestException('A TDS rate is between 0% and 100%');
    if (dto.limitAmount !== undefined && dto.limitAmount <= 0) throw new BadRequestException('A certificate covers more than nothing');
    if (dto.validFrom && dto.validTo && new Date(dto.validTo) < new Date(dto.validFrom)) throw new BadRequestException('A certificate ends after it starts');
  }

  async createCertificate(user: RequestUser, companyId: string, dto: TdsCertificateInput) {
    await this.assertCertificate(companyId, dto);
    const certificateNumber = dto.certificateNumber.trim();
    if (await this.prisma.lowerDeductionCertificate.findUnique({ where: { companyId_certificateNumber: { companyId, certificateNumber } }, select: { id: true } })) {
      throw new ConflictException(`Certificate ${certificateNumber} is already recorded`);
    }
    const certificate = await this.prisma.lowerDeductionCertificate.create({
      data: {
        companyId,
        supplierId: dto.supplierId,
        sectionId: dto.sectionId,
        certificateNumber,
        rate: dto.rate,
        limitAmount: dto.limitAmount,
        validFrom: new Date(dto.validFrom),
        validTo: new Date(dto.validTo),
        createdById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_CERTIFICATE', entityId: certificate.id, newValues: { certificateNumber } });
    return certificate;
  }

  async updateCertificate(user: RequestUser, companyId: string, id: string, dto: Partial<TdsCertificateInput>) {
    const existing = await this.prisma.lowerDeductionCertificate.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Certificate not found');
    await this.assertCertificate(companyId, { ...dto, validFrom: dto.validFrom ?? existing.validFrom.toISOString(), validTo: dto.validTo ?? existing.validTo.toISOString() });
    const certificate = await this.prisma.lowerDeductionCertificate.update({
      where: { id },
      data: {
        rate: dto.rate,
        limitAmount: dto.limitAmount,
        validFrom: dto.validFrom ? new Date(dto.validFrom) : undefined,
        validTo: dto.validTo ? new Date(dto.validTo) : undefined,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_CERTIFICATE', entityId: id, newValues: { ...dto } as Prisma.InputJsonObject });
    return certificate;
  }
}
