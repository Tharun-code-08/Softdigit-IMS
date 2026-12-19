import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BUSINESS_TEMPLATES, templateImport, templateIssues, type BusinessTemplate } from './config-transfer';
import { ConfigPublishService } from './config-publish.service';
import { TenantContext } from '../tenant/tenant-context';

/** The reviewed industry templates a workspace can be set to: key, label, and the industry whose configuration it is built on. */
export const REVIEWED = [
  ['retail', 'Retail', 'Retail'], ['wholesale', 'Wholesale', 'Wholesale'], ['pharmacy', 'Pharmacy', 'Retail'],
  ['manufacturing', 'Manufacturing', 'Manufacturing'], ['apparel', 'Apparel', 'Retail'], ['electronics', 'Electronics', 'Retail'],
  ['food-beverage', 'Food & Beverage', 'Retail'], ['automotive-parts', 'Automotive Parts', 'Manufacturing'],
  ['construction', 'Construction', 'Wholesale'], ['e-commerce', 'E-commerce', 'Retail'],
  ['guest-house', 'Guest house', 'Guest house'],
] as const;

@Injectable()
export class IndustryTemplateService {
  constructor(private readonly prisma: PrismaService, private readonly publisher: ConfigPublishService) {}

  async list(companyId: string) {
    const privateTemplates = await this.prisma.industryTemplate.findMany({ where: { OR: [{ visibility: 'GLOBAL' }, { ownerCompanyId: companyId }] }, include: { versions: { where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, take: 1, select: { version: true } } }, orderBy: [{ industry: 'asc' }, { templateKey: 'asc' }] });
    const known = new Set(privateTemplates.map((row) => row.templateKey));
    const builtins = REVIEWED.filter(([key]) => !known.has(key)).map(([key, label, industry]) => ({ key, label, industry, visibility: 'GLOBAL', version: 1, source: 'reviewed' }));
    return [...builtins, ...privateTemplates.map((row) => ({ key: row.templateKey, label: row.label, industry: row.industry, visibility: row.visibility, version: row.versions[0]?.version ?? 0, source: 'database' }))];
  }

  async get(companyId: string, key: string, version?: number) {
    const builtin = this.builtin(key);
    if (builtin && (!version || version === 1)) return { key: builtin.key, version: 1, metadata: builtin.metadata, package: builtin };
    const row = await this.prisma.industryTemplate.findFirst({ where: { templateKey: key, OR: [{ visibility: 'GLOBAL' }, { ownerCompanyId: companyId }] }, include: { versions: { where: { ...(version ? { version } : { status: 'PUBLISHED' }) }, orderBy: { version: 'desc' }, take: 1 } } });
    if (!row || row.versions.length === 0) throw new NotFoundException('Industry template not found');
    return { key: row.templateKey, version: row.versions[0].version, metadata: { label: row.label, industry: row.industry }, package: row.versions[0].package };
  }

  async preview(companyId: string, key: string, version?: number) {
    const selected = await this.get(companyId, key, version);
    const packageData = selected.package as BusinessTemplate;
    const issues = templateIssues(packageData);
    const current = await this.publisher.compileDraft(companyId);
    const packageModules = Object.keys(packageData.configuration.modules);
    const changes = packageModules.map((moduleKey) => ({ path: 'modules.' + moduleKey, action: 'template-will-update-draft' }));
    return { key, version: selected.version, valid: issues.length === 0, issues, baseVersion: current.baseVersion, changes, leavesPublishedConfigUntouched: true };
  }

  async install(companyId: string, key: string, version: number | undefined, actorId: string, acceptedPaths?: string[]) {
    const selected = await this.get(companyId, key, version);
    const packageData = selected.package as BusinessTemplate;
    const issues = templateIssues(packageData);
    if (issues.length) throw new UnprocessableEntityException({ code: 'TEMPLATE_INVALID', details: issues });
    const imported = templateImport(packageData);
    const modules = acceptedPaths?.length ? imported.modules.filter((row) => acceptedPaths.includes('modules.' + row.moduleKey)) : imported.modules;
    const preview = await this.publisher.importDrafts({ companyId, draft: { mode: 'merge', modules, customFields: [] }, actorId });
    const persisted = await this.ensurePersisted(companyId, selected.key, selected.version, packageData);
    await this.prisma.templateInstallation.upsert({ where: { companyId_templateId: { companyId, templateId: persisted.templateId } }, create: { companyId, templateId: persisted.templateId, versionId: persisted.versionId, installedBy: actorId }, update: { versionId: persisted.versionId, installedBy: actorId, installedAt: new Date(), status: 'DRAFT_APPLIED' } });
    // Installing a template fills the workspace's drafts only. The business template itself (what switches on behaviour such as
    // the Guest house till and kg/g conversion) is set from the platform admin panel, never from here.
    return { key, version: selected.version, appliedToDraft: modules.map((row) => row.moduleKey), preview, publishedConfigChanged: false };
  }

  async createPrivate(companyId: string, actorId: string, packageData: unknown) {
    const issues = templateIssues(packageData);
    if (issues.length) throw new UnprocessableEntityException({ code: 'TEMPLATE_INVALID', details: issues });
    const pkg = packageData as BusinessTemplate;
    const row = await this.prisma.industryTemplate.create({ data: { ownerCompanyId: companyId, templateKey: pkg.key, label: pkg.metadata.label, industry: pkg.metadata.industry, visibility: 'PRIVATE', versions: { create: { version: pkg.version, package: pkg as unknown as Prisma.InputJsonValue, status: 'PUBLISHED', publishedAt: new Date() } } }, include: { versions: true } });
    return { id: row.id, key: row.templateKey, version: row.versions[0].version, createdBy: actorId, visibility: row.visibility };
  }

  private async ensurePersisted(companyId: string, key: string, version: number, pkg: BusinessTemplate) {
    const existing = await this.prisma.industryTemplate.findFirst({ where: { templateKey: key, OR: [{ visibility: 'GLOBAL' }, { ownerCompanyId: companyId }] }, include: { versions: { where: { version } } } });
    if (existing && existing.versions[0]) return { templateId: existing.id, versionId: existing.versions[0].id };
    // A built-in template is stored once for everyone (owner null, GLOBAL). Row security lets a company write only rows it owns, so
    // these shared rows are written with system access (production refused every first install until 2026-12-17: 42501 on
    // industry_templates). Only the shared template and its version are written here; the company's own rows stay scoped.
    return TenantContext.runWithSystemAccess(async () => {
      let row = await this.prisma.industryTemplate.findFirst({ where: { ownerCompanyId: null, templateKey: key } });
      if (!row) row = await this.prisma.industryTemplate.create({ data: { ownerCompanyId: null, templateKey: key, label: pkg.metadata.label, industry: pkg.metadata.industry, visibility: 'GLOBAL' } });
      let found = await this.prisma.templateVersion.findFirst({ where: { templateId: row.id, version } });
      if (!found) found = await this.prisma.templateVersion.create({ data: { templateId: row.id, version, package: pkg as unknown as Prisma.InputJsonValue, status: 'PUBLISHED', publishedAt: new Date() } });
      if (!found) throw new ConflictException('Template version could not be persisted');
      return { templateId: row.id, versionId: found.id };
    });
  }

  private builtin(key: string): BusinessTemplate | null {
    const direct = BUSINESS_TEMPLATES.find((template) => template.key === key);
    if (direct) return direct;
    const alias = REVIEWED.find(([candidate]) => candidate === key);
    if (!alias) return null;
    const source = BUSINESS_TEMPLATES.find((template) => template.key === alias[2].toLowerCase()) ?? BUSINESS_TEMPLATES[0];
    return { ...source, key, metadata: { ...source.metadata, label: alias[1], industry: alias[2], description: alias[1] + ' reviewed industry configuration' } };
  }
}
