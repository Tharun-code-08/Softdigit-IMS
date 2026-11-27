import { BadRequestException, ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { AuditAction, ImportStatus, OnboardingStatus, Prisma, TemplateInstallStatus } from '@prisma/client';
import { BUSINESS_TEMPLATES } from '../../common/config/config-transfer';
import { MODULE_REGISTRY, isModuleKey } from '../../common/config/module-registry';
import { PRICES_INCLUDE_TAX_KEY } from '../../common/gst/prices-include-tax';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { COMPLETED_STATUSES } from '../data-import/import-state';
import { OpeningBalanceLedgerService } from '../opening-balances/opening-balance-ledger.service';
import { RegionalSettingsService } from '../regional-settings/regional-settings.service';
import { StockService } from '../stock/stock.service';
import { addressLine, parseProfile, type BusinessProfileData } from './business-profile';
import { ONBOARDING_TASKS, blockedBy, isSatisfied, progressPercent, taskDefinition, type OnboardingStep, type TaskState } from './onboarding-tasks';
import { TenantConfigService } from './tenant-config.service';

const STEPS: OnboardingStep[] = ['business', 'configuration', 'template', 'data', 'verification'];

type Derived = { status: 'COMPLETED' | 'PENDING'; by: string | null; at: Date | null; evidence: Record<string, unknown> };

export type VerificationCheck = { key: string; label: string; status: 'pass' | 'fail' | 'warn'; detail: string };

/**
 * The onboarding session and checklist. Task completion is derived from the
 * data wherever it can be (a published config version, active shops, a
 * completed import that has not been rolled back), never from a click or an
 * upload alone, and persisted with who completed it and when. Skips are
 * explicit, attributed and only allowed for optional tasks.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: TenantConfigService,
    private readonly regional: RegionalSettingsService,
    private readonly ledger: OpeningBalanceLedgerService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  /** The session, created on first visit. */
  private async session(companyId: string, userId: string) {
    const existing = await this.prisma.tenantOnboarding.findUnique({ where: { companyId } });
    if (existing) return existing;
    try {
      return await this.prisma.tenantOnboarding.create({ data: { companyId, startedBy: userId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return (await this.prisma.tenantOnboarding.findUnique({ where: { companyId } }))!;
      throw err;
    }
  }

  /** What the data says about each derivable task. */
  private async derive(companyId: string, profile: unknown, onboardingStatus: OnboardingStatus, profileBy: string | null, profileAt: Date | null): Promise<Map<string, Derived>> {
    const [regional, shops, locations, installs, version, imports] = await Promise.all([
      this.prisma.tenantRegionalSettings.findUnique({ where: { companyId } }),
      this.prisma.shop.count({ where: { companyId, isActive: true } }),
      this.prisma.storageLocation.count({ where: { shop: { companyId }, isActive: true } }),
      this.prisma.tenantTemplateInstallation.findMany({ where: { companyId }, orderBy: { installedAt: 'desc' }, take: 5 }),
      this.prisma.configVersion.findFirst({ where: { companyId }, orderBy: { version: 'desc' }, select: { version: true, publishedBy: true, publishedAt: true } }),
      this.prisma.importJob.findMany({ where: { companyId, status: { in: [...COMPLETED_STATUSES] } }, orderBy: { completedAt: 'asc' }, select: { id: true, domain: true, committedRows: true, confirmedBy: true, createdBy: true, completedAt: true } }),
    ]);
    const out = new Map<string, Derived>();
    const pending = (evidence: Record<string, unknown> = {}): Derived => ({ status: 'PENDING', by: null, at: null, evidence });
    const parsed = parseProfile(profile);
    out.set('business_profile', parsed.ok ? { status: 'COMPLETED', by: profileBy, at: profileAt, evidence: { businessName: parsed.value.businessName } } : pending({ missing: parsed.issues.length }));
    out.set('regional_settings', regional ? { status: 'COMPLETED', by: profileBy, at: regional.updatedAt, evidence: { currency: regional.accountingCurrency, timeZone: regional.timeZone } } : pending());
    out.set('locations', shops > 0 ? { status: 'COMPLETED', by: null, at: null, evidence: { activeShops: shops, storageLocations: locations } } : pending());
    const published = installs.find((i) => i.status === TemplateInstallStatus.PUBLISHED);
    out.set('industry_template', published ? { status: 'COMPLETED', by: published.publishedBy, at: published.publishedAt, evidence: { templateKey: published.templateKey, version: published.templateVersion } } : pending({ drafted: installs.some((i) => i.status === TemplateInstallStatus.DRAFTED) }));
    out.set('business_modules', version ? { status: 'COMPLETED', by: version.publishedBy, at: version.publishedAt, evidence: { configVersion: version.version } } : pending());
    for (const def of ONBOARDING_TASKS.filter((t) => t.importDomain)) {
      const done = imports.find((i) => i.domain === def.importDomain);
      out.set(def.key, done ? { status: 'COMPLETED', by: done.confirmedBy ?? done.createdBy, at: done.completedAt, evidence: { importId: done.id, committedRows: done.committedRows } } : pending());
    }
    if (onboardingStatus === OnboardingStatus.COMPLETED) out.set('complete_onboarding', { status: 'COMPLETED', by: null, at: null, evidence: {} });
    return out;
  }

  /** Brings the persisted checklist in line with the data and returns it. */
  private async syncTasks(companyId: string, userId: string) {
    const session = await this.session(companyId, userId);
    const derived = await this.derive(companyId, session.businessProfile, session.status, session.startedBy, session.updatedAt);
    const stored = await this.prisma.tenantOnboardingTask.findMany({ where: { companyId } });
    for (const def of ONBOARDING_TASKS) {
      const row = stored.find((s) => s.taskKey === def.key);
      const d = derived.get(def.key);
      if (!row) {
        const created = await this.prisma.tenantOnboardingTask.upsert({
          where: { companyId_taskKey: { companyId, taskKey: def.key } },
          create: { companyId, taskKey: def.key, ...(d?.status === 'COMPLETED' ? { status: 'COMPLETED', completedBy: d.by, completedAt: d.at ?? new Date(), evidence: d.evidence as Prisma.InputJsonValue } : {}) },
          update: {},
        });
        stored.push(created);
        continue;
      }
      if (!d) continue; // verification and completion are set by their own actions
      if (d.status === 'COMPLETED' && row.status !== 'COMPLETED') {
        Object.assign(row, await this.prisma.tenantOnboardingTask.update({ where: { id: row.id }, data: { status: 'COMPLETED', completedBy: d.by ?? row.completedBy, completedAt: d.at ?? new Date(), evidence: d.evidence as Prisma.InputJsonValue } }));
      } else if (d.status === 'PENDING' && row.status === 'COMPLETED') {
        // The evidence is gone (an import rolled back, a shop deactivated).
        Object.assign(row, await this.prisma.tenantOnboardingTask.update({ where: { id: row.id }, data: { status: 'PENDING', completedBy: null, completedAt: null, evidence: { ...d.evidence, reopened: true } as Prisma.InputJsonValue } }));
      }
    }
    return { session, tasks: stored };
  }

  async status(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const { session, tasks } = await this.syncTasks(companyId, user.id);
    const statuses = new Map<string, TaskState>(tasks.map((t) => [t.taskKey, t.status as TaskState]));
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(tasks.flatMap((t) => [t.completedBy, t.skippedBy]).filter((v): v is string => !!v))] } }, select: { id: true, name: true } });
    const name = new Map(users.map((u) => [u.id, u.name]));
    const parsed = parseProfile(session.businessProfile);
    return {
      status: session.status,
      currentStep: session.currentStep,
      revision: session.revision,
      completedAt: session.completedAt,
      completedBy: session.completedBy,
      progress: progressPercent(statuses),
      businessProfile: session.businessProfile,
      profileComplete: parsed.ok,
      canManage: user.permissions.includes('*') || user.permissions.includes('onboarding:manage'),
      tasks: ONBOARDING_TASKS.map((def) => {
        const row = tasks.find((t) => t.taskKey === def.key)!;
        const blocked = blockedBy(def, statuses);
        return {
          ...def,
          status: row.status,
          satisfied: isSatisfied(def, row.status as TaskState),
          blockedBy: blocked,
          completedAt: row.completedAt,
          completedBy: row.completedBy,
          completedByName: row.completedBy ? name.get(row.completedBy) ?? null : null,
          skippedAt: row.skippedAt,
          skippedByName: row.skippedBy ? name.get(row.skippedBy) ?? null : null,
          skipReason: row.skipReason,
          evidence: row.evidence,
        };
      }),
    };
  }

  /** Saves the business profile (with optimistic concurrency) and applies it to the company and regional settings. */
  async saveProfile(user: RequestUser, body: { profile: unknown; revision: number }) {
    const companyId = requireCompanyId(user);
    const parsed = parseProfile(body.profile);
    if (!parsed.ok) throw new UnprocessableEntityException({ code: 'INVALID_BUSINESS_PROFILE', message: parsed.issues[0].message, details: { issues: parsed.issues } });
    const profile = parsed.value;
    await this.session(companyId, user.id);
    const { count } = await this.prisma.tenantOnboarding.updateMany({
      where: { companyId, revision: body.revision },
      data: { businessProfile: profile as unknown as Prisma.InputJsonValue, revision: { increment: 1 }, currentStep: 'configuration' },
    });
    if (count === 0) {
      const current = await this.prisma.tenantOnboarding.findUnique({ where: { companyId }, select: { revision: true } });
      throw new ConflictException({ code: 'ONBOARDING_REVISION_CONFLICT', message: 'Someone else saved the business profile; reload it and try again', details: { expectedRevision: body.revision, currentRevision: current?.revision } });
    }
    // Apply to the records that already hold these facts.
    await this.prisma.company.update({ where: { id: companyId }, data: { companyName: profile.businessName, address: addressLine(profile), updatedById: user.id } });
    await this.regional.update(user, { locale: profile.locale, timeZone: profile.timeZone, accountingCurrency: profile.currency });
    // "Do your prices include tax?" decides how new documents work out GST (MRP pricing, #643).
    const pricesIncludeTax = String(profile.tax.pricesIncludeTax);
    await this.prisma.companySetting.upsert({
      where: { companyId_key: { companyId, key: PRICES_INCLUDE_TAX_KEY } },
      create: { companyId, key: PRICES_INCLUDE_TAX_KEY, value: pricesIncludeTax },
      update: { value: pricesIncludeTax },
    });
    const costing = await this.applyCostingMethod(companyId, profile, user.id);
    await this.markTask(companyId, 'business_profile', user.id, { businessName: profile.businessName });
    await this.audit.log({ companyId, userId: user.id, action: AuditAction.ONBOARDING_UPDATED, entityType: 'TenantOnboarding', entityId: companyId, newValues: { step: 'business', revision: body.revision + 1, industry: profile.industry, currency: profile.currency, taxRegime: profile.tax.regime, pricesIncludeTax: profile.tax.pricesIncludeTax, costing } });
    return { ...(await this.status(user)), costingMethodApplied: costing };
  }

  /** Costing method for shops that have no stock movements yet; changing it later would misvalue stock. */
  private async applyCostingMethod(companyId: string, profile: BusinessProfileData, userId: string) {
    const shops = await this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopNumber: true, costingMethod: true } });
    const moved = new Set((await this.prisma.stockLedger.groupBy({ by: ['shopId'], where: { shopId: { in: shops.map((s) => s.id) } } })).map((m) => m.shopId));
    const changeable = shops.filter((s) => !moved.has(s.id) && s.costingMethod !== profile.operations.costingMethod);
    if (changeable.length) await this.prisma.shop.updateMany({ where: { id: { in: changeable.map((s) => s.id) } }, data: { costingMethod: profile.operations.costingMethod, updatedById: userId } });
    return { method: profile.operations.costingMethod, applied: changeable.map((s) => s.shopNumber), keptBecauseStockMoved: shops.filter((s) => moved.has(s.id) && s.costingMethod !== profile.operations.costingMethod).map((s) => s.shopNumber) };
  }

  private async markTask(companyId: string, taskKey: string, userId: string, evidence: Record<string, unknown>) {
    await this.prisma.tenantOnboardingTask.upsert({
      where: { companyId_taskKey: { companyId, taskKey } },
      create: { companyId, taskKey, status: 'COMPLETED', completedBy: userId, completedAt: new Date(), evidence: evidence as Prisma.InputJsonValue },
      update: { status: 'COMPLETED', completedBy: userId, completedAt: new Date(), evidence: evidence as Prisma.InputJsonValue, skippedAt: null, skippedBy: null, skipReason: null },
    });
  }

  async setStep(user: RequestUser, step: string) {
    if (!STEPS.includes(step as OnboardingStep)) throw new BadRequestException({ code: 'UNKNOWN_STEP', message: `Unknown step "${step}"` });
    const companyId = requireCompanyId(user);
    await this.session(companyId, user.id);
    await this.prisma.tenantOnboarding.update({ where: { companyId }, data: { currentStep: step } });
    return { currentStep: step };
  }

  async skipTask(user: RequestUser, taskKey: string, reason: string) {
    const companyId = requireCompanyId(user);
    const def = taskDefinition(taskKey);
    if (!def) throw new BadRequestException({ code: 'UNKNOWN_TASK', message: `Unknown task "${taskKey}"` });
    if (!def.skippable) throw new BadRequestException({ code: 'TASK_NOT_SKIPPABLE', message: `"${def.label}" is required and cannot be skipped` });
    if (!reason?.trim() || reason.trim().length < 3) throw new BadRequestException({ code: 'SKIP_REASON_REQUIRED', message: 'Say why this step is skipped' });
    const { tasks } = await this.syncTasks(companyId, user.id);
    const row = tasks.find((t) => t.taskKey === taskKey);
    if (row?.status === 'COMPLETED') throw new ConflictException({ code: 'TASK_ALREADY_COMPLETED', message: 'This task is already complete' });
    if (def.importDomain) {
      const active = await this.prisma.importJob.count({ where: { companyId, domain: def.importDomain, status: { in: [ImportStatus.IMPORTING, ImportStatus.ROLLBACK_PENDING] } } });
      if (active) throw new ConflictException({ code: 'IMPORT_IN_PROGRESS', message: 'An import of this type is being written; wait for it to finish' });
    }
    await this.prisma.tenantOnboardingTask.update({ where: { companyId_taskKey: { companyId, taskKey } }, data: { status: 'SKIPPED', skippedBy: user.id, skippedAt: new Date(), skipReason: reason.trim().slice(0, 300) } });
    await this.audit.log({ companyId, userId: user.id, action: AuditAction.ONBOARDING_UPDATED, entityType: 'TenantOnboardingTask', entityId: row?.id, oldValues: { taskKey, status: row?.status }, newValues: { taskKey, status: 'SKIPPED', reason: reason.trim() } });
    return this.status(user);
  }

  async unskipTask(user: RequestUser, taskKey: string) {
    const companyId = requireCompanyId(user);
    if (!taskDefinition(taskKey)) throw new BadRequestException({ code: 'UNKNOWN_TASK', message: `Unknown task "${taskKey}"` });
    await this.prisma.tenantOnboardingTask.updateMany({ where: { companyId, taskKey, status: 'SKIPPED' }, data: { status: 'PENDING', skippedBy: null, skippedAt: null, skipReason: null } });
    await this.audit.log({ companyId, userId: user.id, action: AuditAction.ONBOARDING_UPDATED, entityType: 'TenantOnboardingTask', newValues: { taskKey, status: 'PENDING', unskipped: true } });
    return this.status(user);
  }

  /** Every check that must pass before going live. Writes nothing. */
  async checks(user: RequestUser): Promise<{ passed: boolean; checks: VerificationCheck[] }> {
    const companyId = requireCompanyId(user);
    const { session, tasks } = await this.syncTasks(companyId, user.id);
    const statuses = new Map<string, TaskState>(tasks.map((t) => [t.taskKey, t.status as TaskState]));
    const checks: VerificationCheck[] = [];
    const add = (key: string, label: string, ok: boolean, detail: string, warnOnly = false) => checks.push({ key, label, status: ok ? 'pass' : warnOnly ? 'warn' : 'fail', detail });

    const profile = parseProfile(session.businessProfile);
    add('business_profile', 'Business configuration is valid', profile.ok, profile.ok ? 'Business profile complete' : `${profile.issues.length} field(s) need attention: ${profile.issues.slice(0, 3).map((i) => i.path).join(', ')}`);
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId } });
    add('regional_settings', 'Regional settings saved', !!regional && (!profile.ok || regional.accountingCurrency === profile.value.currency), regional ? `Accounting currency ${regional.accountingCurrency}, time zone ${regional.timeZone}` : 'Not saved yet');
    const shops = await this.prisma.shop.count({ where: { companyId, isActive: true } });
    add('locations', 'At least one operational location exists', shops > 0, `${shops} active store(s)/warehouse(s)`);

    const overview = await this.config.overview(user);
    add('config_published', 'Business configuration is published', overview.activeVersion > 0, overview.activeVersion ? `Live config version ${overview.activeVersion}` : 'Publish the configuration');
    add('config_drafts', 'No unpublished configuration changes', !overview.hasUnpublishedChanges, overview.hasUnpublishedChanges ? `${overview.changes.length} draft change(s) are not live; publish or discard them` : 'Drafts match the live config', true);
    const installs = await this.prisma.tenantTemplateInstallation.findMany({ where: { companyId }, orderBy: { installedAt: 'desc' }, take: 1 });
    const latest = installs[0];
    const templateOk = latest ? latest.status === TemplateInstallStatus.PUBLISHED : statuses.get('industry_template') === 'SKIPPED';
    add('template_published', 'Template configuration is published', templateOk, latest ? (latest.status === TemplateInstallStatus.PUBLISHED ? `${latest.templateKey} v${latest.templateVersion} is live` : `${latest.templateKey} is installed in drafts but not published`) : statuses.get('industry_template') === 'SKIPPED' ? 'Template step skipped' : 'Choose a template or skip the step');
    const template = latest ? BUSINESS_TEMPLATES.find((t) => t.key === latest.templateKey) : undefined;
    const required = [...new Set(['products', ...(template?.catalog?.requiredModules ?? [])])].filter(isModuleKey);
    const live = await this.config.liveModuleState(companyId);
    const missing = required.filter((k) => !live.get(k));
    add('required_modules', 'Required modules are enabled', missing.length === 0, missing.length ? `Enable and publish: ${missing.map((k) => MODULE_REGISTRY[k].label).join(', ')}` : `${required.length} required module(s) enabled`);

    for (const def of ONBOARDING_TASKS.filter((t) => t.importDomain)) {
      const status = statuses.get(def.key) ?? 'PENDING';
      add(def.key, `${def.label}: completed or skipped`, isSatisfied(def, status), status === 'COMPLETED' ? 'Imported' : status === 'SKIPPED' ? 'Skipped' : 'Import the data or skip this step');
    }
    const unresolved = await this.prisma.importJob.findMany({ where: { companyId, status: { in: [ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.ROLLBACK_PENDING, ImportStatus.FAILED, ImportStatus.VALIDATION_FAILED, ImportStatus.READY_TO_IMPORT] } }, select: { id: true, domain: true, status: true, fileName: true } });
    add('unresolved_imports', 'No unresolved import errors', unresolved.length === 0, unresolved.length ? `${unresolved.length} import(s) still open: ${unresolved.slice(0, 3).map((u) => `${u.fileName} (${u.status.toLowerCase().replace(/_/g, ' ')})`).join(', ')}. Finish or cancel them.` : 'All imports are finished');

    const balances = await this.ledger.summary(companyId);
    add('balances_reconciled', 'Opening balances reconcile', balances.reconciled, `Debits ${balances.totals.debit}, credits ${balances.totals.credit} across ${balances.journals} journal(s)`);
    const shopIds = (await this.prisma.shop.findMany({ where: { companyId }, select: { id: true } })).map((s) => s.id);
    let discrepancies = 0;
    for (const id of shopIds) discrepancies += (await this.stock.reconcile(id)).discrepanciesCount;
    add('stock_reconciled', 'Stock ledger reconciles with on-hand quantities', discrepancies === 0, discrepancies ? `${discrepancies} product(s) differ between the ledger and stock summary` : 'Ledger and on-hand quantities match');

    return { passed: checks.every((c) => c.status !== 'fail'), checks };
  }

  /** Runs the checks and records the verification task. */
  async verify(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const result = await this.checks(user);
    if (result.passed) await this.markTask(companyId, 'verify_migration', user.id, { checks: result.checks.length, verifiedAt: new Date().toISOString() });
    else await this.prisma.tenantOnboardingTask.updateMany({ where: { companyId, taskKey: 'verify_migration' }, data: { status: 'PENDING', completedBy: null, completedAt: null, evidence: { failed: result.checks.filter((c) => c.status === 'fail').map((c) => c.key) } } });
    await this.audit.log({ companyId, userId: user.id, action: AuditAction.ONBOARDING_UPDATED, entityType: 'TenantOnboarding', entityId: companyId, newValues: { verification: result.passed ? 'passed' : 'failed', failed: result.checks.filter((c) => c.status === 'fail').map((c) => c.key) } });
    return result;
  }

  /** Completes onboarding only when every mandatory check passes now. */
  async complete(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const session = await this.session(companyId, user.id);
    if (session.status === OnboardingStatus.COMPLETED) return this.status(user);
    const result = await this.verify(user);
    if (!result.passed) {
      throw new ConflictException({ code: 'ONBOARDING_REQUIREMENTS_NOT_MET', message: 'Some requirements are not met yet', details: { checks: result.checks.filter((c) => c.status === 'fail') } });
    }
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.tenantOnboarding.update({ where: { companyId }, data: { status: OnboardingStatus.COMPLETED, completedAt: now, completedBy: user.id, currentStep: 'verification' } }),
      this.prisma.tenantOnboardingTask.upsert({
        where: { companyId_taskKey: { companyId, taskKey: 'complete_onboarding' } },
        create: { companyId, taskKey: 'complete_onboarding', status: 'COMPLETED', completedBy: user.id, completedAt: now },
        update: { status: 'COMPLETED', completedBy: user.id, completedAt: now },
      }),
    ]);
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.ONBOARDING_COMPLETED, entityType: 'TenantOnboarding', entityId: companyId, newValues: { completedAt: now.toISOString(), checks: result.checks.map((c) => `${c.key}:${c.status}`) } });
    return this.status(user);
  }
}
