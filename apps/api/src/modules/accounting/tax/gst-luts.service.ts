import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { financialYearOf, financialYearRange } from '../../../common/utils/gst-invoice-type';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';

type Db = PrismaService | Prisma.TransactionClient;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00.000Z`);

export type LutInput = { gstin: string; financialYear: string; referenceNumber: string; validFrom?: string; validTo?: string };

/** The GSTIN a shop sells under (its GST registration's, else the GSTIN on the shop), and its company. */
export async function shopGstin(db: Db, shopId: string): Promise<{ gstin: string | null; companyId: string | null }> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { companyId: true, taxId: true, gstRegistration: { select: { gstin: true } } } });
  const own = (shop?.gstRegistration?.gstin ?? shop?.taxId ?? '').trim().toUpperCase();
  return { gstin: isValidGstin(own) ? own : null, companyId: shop?.companyId ?? null };
}

/**
 * The letter of undertaking a shop's zero-rated supply on a date is made under (slice 9.3): its GSTIN's LUT that
 * covers the date. Refused, saying what to do, when there is none.
 */
export async function lutFor(db: Db, shopId: string, date: Date): Promise<{ id: string; referenceNumber: string }> {
  const { gstin, companyId } = await shopGstin(db, shopId);
  if (!gstin || !companyId) throw new BadRequestException('An export or SEZ supply under a letter of undertaking needs the shop to have a GSTIN');
  // Under a share lock, held to the end of the invoice's transaction: a LUT being narrowed meanwhile is waited for, and
  // its dates are checked again as they then are.
  const day = iso(date);
  const [lut] = await db.$queryRaw<{ id: string; referenceNumber: string }[]>`
    SELECT id, reference_number AS "referenceNumber" FROM gst_luts
    WHERE company_id = ${companyId}::uuid AND gstin = ${gstin} AND valid_from <= ${day}::date AND valid_to >= ${day}::date
    FOR SHARE`;
  if (!lut) {
    throw new BadRequestException(`${gstin} has no letter of undertaking covering ${iso(date)} (financial year ${financialYearOf(date)}): record it under GST setup, or supply on payment of IGST`);
  }
  return lut;
}

/**
 * Letters of undertaking (form GST RFD-11), one per GSTIN and financial year (slice 9.3). Reading needs compliance:read,
 * changing them compliance:write. One an invoice was made under cannot be deleted, nor narrowed to leave that invoice out.
 */
@Injectable()
export class GstLutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(companyId: string) {
    const luts = await this.prisma.gstLut.findMany({ where: { companyId }, orderBy: [{ financialYear: 'desc' }, { gstin: 'asc' }], include: { _count: { select: { invoices: true } } } });
    return luts.map((l) => ({ id: l.id, gstin: l.gstin, financialYear: l.financialYear, referenceNumber: l.referenceNumber, validFrom: iso(l.validFrom), validTo: iso(l.validTo), invoices: l._count.invoices }));
  }

  async create(user: RequestUser, companyId: string, input: LutInput) {
    const data = await this.checked(companyId, input);
    try {
      const lut = await this.prisma.gstLut.create({ data: { companyId, ...data, createdById: user.id, updatedById: user.id } });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'GST_LUT', entityId: lut.id, newValues: { gstin: lut.gstin, financialYear: lut.financialYear, referenceNumber: lut.referenceNumber } });
      return (await this.list(companyId)).find((l) => l.id === lut.id)!;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`${data.gstin} already has a letter of undertaking for ${data.financialYear}`);
      throw error;
    }
  }

  async update(user: RequestUser, companyId: string, id: string, input: Partial<Pick<LutInput, 'referenceNumber' | 'validFrom' | 'validTo'>>) {
    const lut = await this.prisma.gstLut.findFirst({ where: { id, companyId } });
    if (!lut) throw new NotFoundException('Letter of undertaking not found');
    const data = await this.checked(companyId, { gstin: lut.gstin, financialYear: lut.financialYear, referenceNumber: input.referenceNumber ?? lut.referenceNumber, validFrom: input.validFrom ?? iso(lut.validFrom), validTo: input.validTo ?? iso(lut.validTo) });
    // Locked first: an invoice being made under it meanwhile is waited for, and counted.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM gst_luts WHERE id = ${id}::uuid FOR UPDATE`;
      const outside = await tx.invoiceHeader.count({ where: { lutId: id, OR: [{ invoiceDate: { lt: data.validFrom } }, { invoiceDate: { gt: data.validTo } }] } });
      if (outside) throw new ConflictException(`${outside} invoice${outside === 1 ? ' was' : 's were'} made under it outside those dates`);
      await tx.gstLut.update({ where: { id }, data: { referenceNumber: data.referenceNumber, validFrom: data.validFrom, validTo: data.validTo, updatedById: user.id } });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_LUT', entityId: id, oldValues: { referenceNumber: lut.referenceNumber, validFrom: iso(lut.validFrom), validTo: iso(lut.validTo) }, newValues: { referenceNumber: data.referenceNumber, validFrom: iso(data.validFrom), validTo: iso(data.validTo) } });
    return (await this.list(companyId)).find((l) => l.id === id)!;
  }

  async remove(user: RequestUser, companyId: string, id: string) {
    const lut = await this.prisma.gstLut.findFirst({ where: { id, companyId }, include: { _count: { select: { invoices: true } } } });
    if (!lut) throw new NotFoundException('Letter of undertaking not found');
    if (lut._count.invoices) throw new ConflictException(`${lut._count.invoices} invoice${lut._count.invoices === 1 ? ' was' : 's were'} made under it, so it stays`);
    await this.prisma.gstLut.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'GST_LUT', entityId: id, oldValues: { gstin: lut.gstin, financialYear: lut.financialYear, referenceNumber: lut.referenceNumber } });
    return { id };
  }

  /** One of the company's GSTINs, a financial year written "2026-27", the ARN, and dates inside that year. */
  private async checked(companyId: string, input: LutInput) {
    const gstin = input.gstin.trim().toUpperCase();
    const [registration, shop] = await Promise.all([
      this.prisma.gstRegistration.findFirst({ where: { companyId, gstin }, select: { id: true } }),
      this.prisma.shop.findFirst({ where: { companyId, taxId: { equals: gstin, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    if (!isValidGstin(gstin) || (!registration && !shop)) throw new BadRequestException(`${gstin || 'That'} is not one of your GSTINs`);
    const year = financialYearRange(input.financialYear);
    if (!year) throw new BadRequestException('Write the financial year as 2026-27');
    const referenceNumber = input.referenceNumber.trim().toUpperCase();
    if (!/^[A-Z0-9]{10,20}$/.test(referenceNumber)) throw new BadRequestException("The LUT's ARN is 10 to 20 letters and digits, as the GST portal gave it");
    const validFrom = input.validFrom ? day(input.validFrom) : year.from;
    const validTo = input.validTo ? day(input.validTo) : year.to;
    if (Number.isNaN(validFrom.getTime()) || Number.isNaN(validTo.getTime())) throw new BadRequestException('Give the dates as YYYY-MM-DD');
    if (validFrom < year.from || validTo > year.to || validFrom > validTo) {
      throw new BadRequestException(`A letter of undertaking for ${input.financialYear.trim()} is valid between ${iso(year.from)} and ${iso(year.to)}`);
    }
    return { gstin, financialYear: input.financialYear.trim(), referenceNumber, validFrom, validTo };
  }
}
