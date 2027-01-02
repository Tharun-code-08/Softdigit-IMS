import { ForbiddenException, Injectable } from '@nestjs/common';
import { EinvoiceStatus, EwayBillStatus } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { ONE_TIME_SUPPLIER_CODE, WALK_IN_CUSTOMER_CODE } from '../../common/utils/casual-parties';
import { accessibleShopIds, isShopScopedRole, shopListWhere } from '../../common/utils/shop-scope';
import { ModuleAccessService } from '../../common/config/module-access.service';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { taxIdentity, type TaxIdentity } from './tax-identity';

export type EwayBillItem = { id: string; shopId: string; ewayBillNumber: string; toName: string; vehicleNumber: string | null; validUpto: string | null };
export type ComplianceSummary = {
  /** Null when e-way bills are off. */
  ewayBills: { active: number; expiringIn24h: number; lapsed: number; expiring: EwayBillItem[]; lapsedList: EwayBillItem[] } | null;
  /** Null unless GST & TDS (the compliance module) is on and the user holds compliance:read. */
  einvoices: { pending: number; failed: number } | null;
  /** Customers and suppliers with no GSTIN (they are billed as B2C); null on the same terms as e-invoices. */
  parties: { missingGstin: number } | null;
};

const DAY_MS = 24 * 3600_000;

type ProfileJson = { tax?: { pan?: unknown; legalName?: unknown }; state?: unknown; address?: { postalCode?: unknown } };
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Compliance home (B1.1): the company's tax identity, gathered from what is already stored. */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
  ) {}

  /**
   * Compliance home (apps plan S7): e-way bills in force, expiring within a day, or
   * past their validity but not marked expired (only the shops the user may see);
   * and e-invoices still waiting for an IRN or refused.
   */
  async summary(user: RequestUser, now = new Date()): Promise<ComplianceSummary> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Company context is required');
    const [ewayOn, gstOn] = await Promise.all([
      this.modules.isEnabled(companyId, user.shopId, 'eway-bills'),
      this.modules.isEnabled(companyId, user.shopId, 'compliance'),
    ]);
    if (!ewayOn && !gstOn) {
      throw new ForbiddenException({ code: 'MODULE_DISABLED', message: 'Compliance needs e-way bills or GST & TDS switched on' });
    }
    const select = { id: true, shopId: true, ewayBillNumber: true, toName: true, vehicleNumber: true, validUpto: true } as const;
    const item = (b: { id: string; shopId: string; ewayBillNumber: string; toName: string; vehicleNumber: string | null; validUpto: Date | null }): EwayBillItem => ({ ...b, validUpto: b.validUpto?.toISOString() ?? null });
    const ewayBills = ewayOn
      ? await (async () => {
          const base = { status: EwayBillStatus.GENERATED, shop: { AND: [{ companyId }, shopListWhere(user)] } };
          const soon = new Date(now.getTime() + DAY_MS);
          const expiringWhere = { ...base, validUpto: { gt: now, lte: soon } };
          const lapsedWhere = { ...base, validUpto: { lte: now } };
          const [active, expiringIn24h, lapsedCount, expiring, lapsed] = await Promise.all([
            this.prisma.ewayBill.count({ where: { ...base, OR: [{ validUpto: null }, { validUpto: { gt: now } }] } }),
            this.prisma.ewayBill.count({ where: expiringWhere }),
            this.prisma.ewayBill.count({ where: lapsedWhere }),
            this.prisma.ewayBill.findMany({ where: expiringWhere, orderBy: { validUpto: 'asc' }, take: 5, select }),
            this.prisma.ewayBill.findMany({ where: lapsedWhere, orderBy: { validUpto: 'desc' }, take: 5, select }),
          ]);
          return { active, expiringIn24h, lapsed: lapsedCount, expiring: expiring.map(item), lapsedList: lapsed.map(item) };
        })()
      : null;
    const einvoices =
      gstOn && holdsPermission(user.permissions ?? [], 'compliance:read')
        ? await this.prisma.einvoiceDocument
            .groupBy({ by: ['status'], where: { companyId, status: { in: [EinvoiceStatus.PENDING, EinvoiceStatus.FAILED] } }, _count: { _all: true } })
            .then((rows) => ({
              pending: rows.find((r) => r.status === EinvoiceStatus.PENDING)?._count._all ?? 0,
              failed: rows.find((r) => r.status === EinvoiceStatus.FAILED)?._count._all ?? 0,
            }))
        : null;
    const parties =
      gstOn && holdsPermission(user.permissions ?? [], 'compliance:read')
        ? await Promise.all([
            this.prisma.customer.count({ where: { shop: { companyId }, isActive: true, customerCode: { not: WALK_IN_CUSTOMER_CODE }, OR: [{ taxId: null }, { taxId: '' }] } }),
            this.prisma.supplier.count({ where: { companyId, isActive: true, deletedAt: null, supplierCode: { not: ONE_TIME_SUPPLIER_CODE }, OR: [{ taxId: null }, { taxId: '' }] } }),
          ]).then(([customers, suppliers]) => ({ missingGstin: customers + suppliers }))
        : null;
    return { ewayBills, einvoices, parties };
  }

  /**
   * `einvoicingAvailable`: GST & TDS is on, so GST set-up is where a GSTIN, legal name or address is fixed.
   * `booksAvailable`: Accounting is on, so the PAN is one of the books' settings; else it is in the business profile.
   */
  async taxIdentity(user: RequestUser): Promise<TaxIdentity & { einvoicingAvailable: boolean; booksAvailable: boolean }> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Company context is required');
    const [ewayBillsOn, gstOn, booksOn] = await Promise.all([
      this.modules.isEnabled(companyId, user.shopId, 'eway-bills'),
      this.modules.isEnabled(companyId, user.shopId, 'compliance'),
      this.modules.isEnabled(companyId, user.shopId, 'accounting'),
    ]);
    if (!ewayBillsOn && !gstOn) {
      throw new ForbiddenException({ code: 'MODULE_DISABLED', message: 'Compliance needs e-way bills or GST & TDS switched on' });
    }
    const [company, settings, onboarding, registrations, shops] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true, address: true } }),
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { pan: true } }),
      this.prisma.tenantOnboarding.findUnique({ where: { companyId }, select: { businessProfile: true } }),
      gstOn
        ? this.prisma.gstRegistration.findMany({
            where: { companyId },
            select: { gstin: true, legalName: true, address: true, pincode: true, isActive: true, einvoiceEnabled: true, ewaybillEnabled: true },
          })
        : Promise.resolve([]),
      this.prisma.shop.findMany({
        where: { companyId, isActive: true, ...(isShopScopedRole(user.role) ? { id: { in: accessibleShopIds(user) } } : {}) },
        select: { shopName: true, taxId: true },
        orderBy: { shopNumber: 'asc' },
      }),
    ]);
    const profile = (onboarding?.businessProfile ?? {}) as ProfileJson;
    const result = taxIdentity({
      company: { name: company?.companyName ?? '', address: company?.address ?? null },
      pan: str(settings?.pan) ?? str(profile.tax?.pan),
      profile: { legalName: str(profile.tax?.legalName), state: str(profile.state), postalCode: str(profile.address?.postalCode) },
      registrations,
      shops: shops.map((s) => ({ name: s.shopName, taxId: s.taxId })),
      ewayBillsOn,
    });
    return { ...result, einvoicingAvailable: gstOn, booksAvailable: booksOn && settings !== null };
  }
}
