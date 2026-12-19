import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { BUSINESS_TEMPLATE_KEY } from '../../common/business-template';
import { REVIEWED } from '../../common/config/industry-template.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

export type BusinessTemplateOption = { key: string; label: string; industry: string };
export type BusinessTemplateView = {
  /** The template the workspace runs on; null: none (the standard behaviour). */
  template: string | null;
  options: BusinessTemplateOption[];
  /** The templates that change behaviour (not only configuration): what switching them on does. */
  behaviour: Record<string, string>;
};

/** What a template switches on, in words, for the admin panel. Only templates that change behaviour are listed. */
const BEHAVIOUR: Record<string, string> = {
  'guest-house': 'Canteen menu at the till, parcel timings, optional walk-in name, blank-friendly import, and kg/g and l/ml converting by themselves on stock documents.',
};

/**
 * A workspace's business template (the industry it runs on). It decides behaviour, so a workspace cannot change it: the
 * company settings API refuses it, and installing or publishing a template from the workspace fills its configuration
 * only. This is the one place that sets it, for a platform administrator.
 */
@Injectable()
export class PlatformBusinessTemplateService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly options: BusinessTemplateOption[] = REVIEWED.map(([key, label, industry]) => ({ key, label, industry }));

  private async assertCompany(companyId: string): Promise<void> {
    const company = await TenantContext.runWithSystemAccess(() => this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }));
    if (!company) throw new NotFoundException('Workspace not found');
  }

  private async current(companyId: string): Promise<string | null> {
    const row = await TenantContext.runWithSystemAccess(() => this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: BUSINESS_TEMPLATE_KEY } }, select: { value: true } }));
    return row?.value.trim() || null;
  }

  async view(companyId: string): Promise<BusinessTemplateView> {
    await this.assertCompany(companyId);
    return { template: await this.current(companyId), options: this.options, behaviour: BEHAVIOUR };
  }

  /** Sets the template (null: back to none). Returns what it was and the new view. */
  async set(companyId: string, template: string | null): Promise<{ before: string | null; view: BusinessTemplateView }> {
    await this.assertCompany(companyId);
    if (template !== null && !this.options.some((o) => o.key === template)) {
      throw new UnprocessableEntityException(`"${template}" is not a business template. Choose one from the list.`);
    }
    const before = await this.current(companyId);
    if (before !== template) {
      await TenantContext.runWithSystemAccess(async () => {
        if (template === null) await this.prisma.companySetting.deleteMany({ where: { companyId, key: BUSINESS_TEMPLATE_KEY } });
        else await this.prisma.companySetting.upsert({ where: { companyId_key: { companyId, key: BUSINESS_TEMPLATE_KEY } }, create: { companyId, key: BUSINESS_TEMPLATE_KEY, value: template }, update: { value: template } });
      });
    }
    return { before, view: { template, options: this.options, behaviour: BEHAVIOUR } };
  }
}
