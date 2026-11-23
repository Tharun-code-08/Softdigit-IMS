import { ForbiddenException, Injectable } from '@nestjs/common';
import { EinvoiceStatus, EwayBillStatus } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { accessibleShopIds, isShopScopedRole, shopListWhere } from '../../common/utils/shop-scope';
import { ModuleAccessService } from '../../common/config/module-access.service';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { taxIdentity, type TaxIdentity } from './tax-identity';

export type EwayBillItem = { id: string; ewayBillNumber: string; toName: string; vehicleNumber: string | null; validUpto: string | null };
export type ComplianceSummary = {
  /** Null when e-way bills are off. */
  ewayBills: { active: number; expiringIn24h: number; lapsed: number; expiring: EwayBillItem[]; lapsedList: EwayBillItem[] } | null;
  /** Null unless accounting is on and the user may read the books. */
  einvoices: { pending: number; failed: number } | null;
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
    const [ewayOn, accountingOn] = await Promise.all([
      this.modules.isEnabled(companyId, user.shopId, 'eway-bills'),
      this.modules.isEnabled(companyId, user.shopId, 'accounting'),
    ]);
    if (!ewayOn && !accountingOn) {
      throw new ForbiddenException({ code: 'MODULE_DISABLED', message: 'Compliance needs e-way bills or accounting switched on' });
    }
    const select = { id: true, ewayBillNumber: true, toName: true, vehicleNumber: true, validUpto: true } as const;
    const item = (b: { id: string; ewayBillNumber: string; toName: string; vehicleNumber: string | null; validUpto: Date | null }): EwayBillItem => ({ ...b, validUpto: b.validUpto?.toISOString() ?? null });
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
      accountingOn && holdsPermission(user.permissions ?? [], 'accounting:read')
        ? await this.prisma.einvoiceDocument
            .groupBy({ by: ['status'], where: { companyId, status: { in: [EinvoiceStatus.PENDING, EinvoiceStatus.FAILED] } }, _count: { _all: true } })
            .then((rows) => ({
              pending: rows.find((r) => r.status === EinvoiceStatus.PENDING)?._count._all ?? 0,
              failed: rows.find((r) => r.status === EinvoiceStatus.FAILED)?._count._all ?? 0,
            }))
        : null;
    return { ewayBills, einvoices };
  }

  async taxIdentity(user: RequestUser): Promise<TaxIdentity & { einvoicingAvailable: boolean }> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Company context is required');
    const [ewayBillsOn, accountingOn] = await Promise.all([
      this.modules.isEnabled(companyId, user.shopId, 'eway-bills'),
      this.modules.isEnabled(companyId, user.shopId, 'accounting'),
    ]);
    if (!ewayBillsOn && !accountingOn) {
      throw new ForbiddenException({ code: 'MODULE_DISABLED', message: 'Compliance needs e-way bills or accounting switched on' });
    }
    const [company, settings, onboarding, registrations, shops] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true, address: true } }),
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { pan: true } }),
      this.prisma.tenantOnboarding.findUnique({ where: { companyId }, select: { businessProfile: true } }),
      accountingOn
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
    return { ...result, einvoicingAvailable: accountingOn };
  }
}
