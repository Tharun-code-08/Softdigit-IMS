import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { UserPreferenceService } from '../../common/config/user-preference.service';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { UpdateRegionalSettingsDto } from './dto/regional-settings.dto';

const DEFAULTS = { locale: 'en-IN', timeZone: 'Asia/Kolkata', accountingCurrency: 'INR', dateStyle: 'medium', numberStyle: 'decimal' } as const;
const ORG_ADMINS = new Set<RoleName>([RoleName.OWNER, RoleName.ADMIN]);

function assertIntlValue(locale: string, timeZone: string) {
  try { new Intl.NumberFormat(locale); new Intl.DateTimeFormat(locale, { timeZone }); }
  catch { throw new BadRequestException('Unsupported locale or IANA time zone'); }
}

@Injectable()
export class RegionalSettingsService {
  constructor(private readonly prisma: PrismaService, private readonly preferences: UserPreferenceService) {}

  async effective(user: RequestUser) {
    const companyId = requireTenantCompanyId();
    const [tenant, personal] = await Promise.all([
      this.prisma.tenantRegionalSettings.findUnique({ where: { companyId } }),
      this.preferences.getRegional(user.id),
    ]);
    const policy = tenant ?? { companyId, ...DEFAULTS };
    const locale = personal.locale ?? policy.locale;
    const timeZone = personal.timeZone ?? policy.timeZone;
    assertIntlValue(locale, timeZone);
    return { tenant: policy, presentation: { locale, timeZone, dateStyle: policy.dateStyle, numberStyle: policy.numberStyle, currency: policy.accountingCurrency }, personalOverride: personal };
  }

  async update(user: RequestUser, dto: UpdateRegionalSettingsDto) {
    if (!ORG_ADMINS.has(user.role)) throw new ForbiddenException('Only tenant administrators may update regional policy');
    const companyId = requireTenantCompanyId();
    const current = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId } });
    const next = { ...DEFAULTS, ...current, ...dto };
    assertIntlValue(next.locale, next.timeZone);
    // This policy never parses or rewrites stored values. Changing it changes
    // display/default policy only; document records retain their own currency.
    return this.prisma.tenantRegionalSettings.upsert({ where: { companyId }, create: { companyId, ...next }, update: dto });
  }
}
