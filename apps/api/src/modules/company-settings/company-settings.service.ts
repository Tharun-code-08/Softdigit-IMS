import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { cachedReference } from '../../common/cache/reference-cache';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { BUSINESS_TEMPLATE_KEY } from '../../common/business-template';

const INTERNAL_PREFIXES = ['dashboard-layout-', 'document-design:', 'tenant-quota-', 'tenant-rate-', 'tenant-operational-alerts-', 'tenant-usage-', 'storage-ledger-'];

/** Settings a workspace can read (the app decides what to show from them) but never write: only the platform admin panel sets them. */
const PLATFORM_SET_KEYS = [BUSINESS_TEMPLATE_KEY];

@Injectable()
export class CompanySettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return cachedReference(this.prisma, ['CompanySetting'], `settings:${companyId}`, () => this.prisma.companySetting.findMany({
      where: { companyId, AND: INTERNAL_PREFIXES.map((prefix) => ({ NOT: { key: { startsWith: prefix } } })) },
      orderBy: { key: 'asc' },
    }));
  }

  async get(user: RequestUser, key: string) {
    const companyId = requireCompanyId(user);
    this.assertPublicKey(key);
    const setting = await this.prisma.companySetting.findUnique({
      where: { companyId_key: { companyId, key } },
    });
    if (!setting) {
      throw new NotFoundException(`Setting with key "${key}" not found`);
    }
    return setting;
  }

  async upsert(user: RequestUser, key: string, value: string) {
    const companyId = requireCompanyId(user);
    this.assertPublicKey(key);
    if (PLATFORM_SET_KEYS.includes(key)) throw new ForbiddenException('The business template is set by Softdigit. Ask us to change it for your workspace.');
    return this.prisma.companySetting.upsert({
      where: { companyId_key: { companyId, key } },
      create: { companyId, key, value },
      update: { value },
    });
  }

  private assertPublicKey(key: string) {
    if (INTERNAL_PREFIXES.some((prefix) => key.startsWith(prefix))) throw new ForbiddenException('This setting is managed by the server or an audited platform administrator');
  }

  async getSetting(companyId: string, key: string): Promise<string | null> {
    const setting = await this.prisma.companySetting.findUnique({
      where: { companyId_key: { companyId, key } },
    });
    return setting ? setting.value : null;
  }

  async getUnknownBarcodePolicy(companyId: string): Promise<'AUTO_CREATE' | 'ASK' | 'REJECT'> {
    const value = await this.getSetting(companyId, 'UNKNOWN_BARCODE_POLICY');
    if (value === 'AUTO_CREATE' || value === 'REJECT') {
      return value;
    }
    return 'ASK'; // Default policy
  }
}
