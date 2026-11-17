import { ForbiddenException, Injectable } from '@nestjs/common';
import { ModuleAccessService } from '../../common/config/module-access.service';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { taxIdentity, type TaxIdentity } from './tax-identity';

type ProfileJson = { tax?: { pan?: unknown; legalName?: unknown }; state?: unknown; address?: { postalCode?: unknown } };
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Compliance home (B1.1): the company's tax identity, gathered from what is already stored. */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
  ) {}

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
      this.prisma.shop.findMany({ where: { companyId, isActive: true }, select: { shopName: true, taxId: true }, orderBy: { shopNumber: 'asc' } }),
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
