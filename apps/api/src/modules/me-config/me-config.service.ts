import { Injectable, NotFoundException } from '@nestjs/common';
import { RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { createHash } from 'crypto';
import { ConfigResolverService, requireTenantCompanyId } from '../../common/config/config-resolver.service';
import {
  APP_ACCESS,
  APPS,
  type AppId,
  MODULE_KEYS,
  MODULE_REGISTRY,
  type ModuleApp,
  ModuleKey,
  ModuleSettings,
  SIDEBAR_SECTIONS,
  SidebarSectionId,
} from '../../common/config/module-registry';
import { companyBusinessTemplate } from '../../common/business-template';
import { canReadField, canWriteField } from '../../common/config/custom-field-values';
import type { CustomFieldSnapshot } from '../../common/config/custom-fields';
import { ModuleRegistryService } from '../../common/config/module-registry.service';
import { UserPreferenceService } from '../../common/config/user-preference.service';
import type { UserPreferences } from '../../common/config/user-preference.schema';
import { entitledTo, grantedFeatures } from '../../common/plans/feature-grants';
import { planAllowsFeature, type PlanFeature } from '../../common/plans/plan-config';
import type { RequestUser } from '../../common/types/request-user';
import type { PhoneSection } from '../platform-notifications/phone-switches';
import { cachedReference } from '../../common/cache/reference-cache';
import { PrismaService } from '../../prisma/prisma.service';
import { ExtensionRuntimeService } from '../extensions/extension-runtime.service';
import { appOrigins } from '../../common/auth/app-certificates';
import { HrDoor } from '../../common/auth/hr-door.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { BillingQuoteService } from '../billing/billing-quote.service';
import { SubscriptionService } from '../billing/subscription.service';
import { PHONE_ABILITIES, RESTORE_SIGN_IN } from './phone-abilities';

export type MeSidebarLink = {
  /** A module key, or `ext:<extension>:<menu>` for a tenant extension's entry (#196). */
  key: ModuleKey | `ext:${string}`;
  label: string;
  path: string;
  icon: string;
  /** Plan does not include it: shown with a lock, as the web app does today. */
  locked: boolean;
};

/**
 * Why a module is not usable, first reason wins: the tenant's config turned it (or a
 * module it needs) off, the plan excludes it, it is org-admin only, or the user lacks
 * the permission. Lets the client show the right message: only `plan` gets an upgrade CTA.
 */
export type ModuleBlock = 'config' | 'plan' | 'role' | 'permission';

/** A published custom field as a form needs it, for this user. Only sent when the module has some. */
export type MeCustomField = Omit<CustomFieldSnapshot, 'readRoles' | 'writeRoles'> & { writable: boolean };

/** Why the workspace is read-only; the phone has its own words for each. */
export type MePlanReason = 'TRIAL_ENDED' | 'PLAN_ENDED' | 'PLAN_SUSPENDED';
export type MePlanCounts<T> = { users: T; branches: T; products: T };

/** The plan as the phone app shows it: facts only, never a price, a link or a call to buy. */
export type MePlan = {
  /** The plan's name under the price rules in force for this workspace. */
  name: string;
  priceVersion: 'legacy' | '2027';
  state: 'trial' | 'active' | 'read_only';
  /** Only with `read_only`. */
  reason: MePlanReason | null;
  /** When the trial or the paid period ends. A date, not a number of days, so the answer does not change overnight. */
  validUntil: string | null;
  /** Only for holders of billing:manage. A limit of null means no limit. */
  limits?: MePlanCounts<number | null>;
  usage?: MePlanCounts<number>;
  /** What the plan, or a grant to the workspace, opens beyond the modules, of what the app asks for. Empty once the plan has ended. */
  has: PlanFeature[];
};

export type MeConfigResponse = {
  /** Published config version in effect; 0 = registry defaults. */
  version: number;
  modules: Record<
    ModuleKey,
    // requiredPlan: the lowest plan that includes a module blocked by the plan (absent otherwise).
    { usable: boolean; blockedBy: ModuleBlock | null; requiredPlan?: 'PRO' | 'PLUS'; label: string; app: ModuleApp; alsoInApps: AppId[]; config: ModuleSettings & { customFields?: MeCustomField[] } }
  >;
  /**
   * The launcher's apps, in order. An app is usable when this user can open at least one
   * of its modules and passes the app's own rule (Admin: org admins only).
   */
  apps: { id: AppId; title: string; usable: boolean }[];
  sidebar: { id: SidebarSectionId; title: string; children: MeSidebarLink[] }[];
  preferences: Record<string, UserPreferences>;
  /** The business template the company runs on (e.g. "guest-house"), or null: some pages belong to one template. */
  businessTemplate: string | null;
  /** Effective display policy; monetary records remain stored in canonical values. */
  regional: { locale: string; timeZone: string; currency: string; dateStyle: string; numberStyle: string };
  /** Phone app only: the sections switched off for the build that asks. Not sent to the website or the desktop app. */
  phoneOff?: PhoneSection[];
  /** Phone app only, like `phoneOff`: the workspace's plan. */
  plan?: MePlan;
  /** Phone app only, like `phoneOff`: what this server can do that an older one cannot (phone-abilities.ts). */
  serverCan?: string[];
  /** Phone app only, and only for holders of user:manage: whether this sign-in may invite, give a role and switch somebody on. */
  mayChangeLogins?: boolean;
  /** Phone app only: this person can look a GSTIN up on the GST portal (POST /accounting/gst-portal/gstin/lookup). Absent when not. */
  gstPortal?: true;
};

const ORG_ADMIN_ROLES: ReadonlySet<RoleName> = new Set([RoleName.OWNER, RoleName.ADMIN]);

@Injectable()
export class MeConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: ConfigResolverService,
    private readonly registry: ModuleRegistryService,
    private readonly preferences: UserPreferenceService,
    private readonly extensions: ExtensionRuntimeService,
    private readonly subscriptions: SubscriptionService,
    private readonly quotes: BillingQuoteService,
    private readonly hrDoor?: HrDoor,
  ) {}

  /** The plan block of the phone app (see MePlan). */
  async planSummary(user: RequestUser): Promise<MePlan | undefined> {
    const companyId = requireTenantCompanyId();
    const [snapshot, pricing, blocked] = await Promise.all([
      this.subscriptions.getSnapshotForUser(user),
      this.quotes.pricingContext(companyId),
      this.subscriptions.writeBlockReason(companyId),
    ]);
    if (!snapshot) return undefined;
    const isTrial = snapshot.plan === SubscriptionPlan.TRIAL;
    // The same switch the write guard reads: with it off nothing is refused, so nothing is called read-only.
    const readOnly = blocked !== null && process.env.SUBSCRIPTION_READ_ONLY_ENFORCED !== 'false';
    const reason: MePlanReason | null = !readOnly ? null : isTrial ? 'TRIAL_ENDED' : snapshot.status === SubscriptionStatus.SUSPENDED ? 'PLAN_SUSPENDED' : 'PLAN_ENDED';
    const plan: MePlan = {
      name: pricing.planName,
      priceVersion: pricing.version,
      state: readOnly ? 'read_only' : isTrial ? 'trial' : 'active',
      reason,
      validUntil: isTrial ? snapshot.trialEndsAt : snapshot.subscriptionEndsAt,
      has: snapshot.features.enterpriseReports ? ['enterprise_reports'] : [],
    };
    if (!holdsPermission(user.permissions ?? [], 'billing:manage')) return plan;
    // Counted as the plan's own limit checks count them.
    const used = await this.quotes.usage(companyId);
    return {
      ...plan,
      limits: { users: snapshot.limits.maxUsers, branches: snapshot.limits.maxWarehouses, products: snapshot.limits.maxSkus },
      usage: { users: used.users, branches: used.warehouses, products: used.skus },
    };
  }

  /** Whether this sign-in may add a login or change one; unknown for somebody who manages no users. */
  async mayChangeLogins(user: RequestUser): Promise<boolean | undefined> {
    return holdsPermission(user.permissions ?? [], 'user:manage') ? this.hrDoor?.mayAddWayIn(user) : undefined;
  }

  /**
   * Whether a GSTIN can be looked up: that goes through the company's own credentials at the portal, so one of its
   * registrations must have verified ones. Not looked up for somebody who may not ask the portal anyway.
   */
  async gstPortal(user: RequestUser): Promise<boolean> {
    if (!holdsPermission(user.permissions ?? [], 'shop:write')) return false;
    const companyId = requireTenantCompanyId();
    return (await this.prisma.gstRegistration.count({ where: { companyId, isActive: true, gspVerifiedAt: { not: null }, gspProvider: { not: null } } })) > 0;
  }

  /**
   * Everything the client needs to render for this user, plus a strong ETag over it. `phoneOff`, `plan`, `mayChangeLogins`
   * and `gstPortal`: the phone app only, which also gets `serverCan`.
   */
  async build(user: RequestUser, phoneOff?: PhoneSection[], plan?: MePlan, mayChangeLogins?: boolean, gstPortal?: boolean): Promise<{ body: MeConfigResponse; etag: string }> {
    const companyId = requireTenantCompanyId();
    const company = await cachedReference(this.prisma, ['Company', 'TenantRegionalSettings', 'CompanyFeatureGrant'], `me-config:${companyId}`, () => this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true, regionalSettings: true, featureGrants: { where: { revokedAt: null }, select: { feature: true, endsAt: true, revokedAt: true } } },
    }));
    if (!company) throw new NotFoundException('Company not found');
    // The phone reads this: a feature granted to this shop is usable and unlocked, so no screen keeps saying "Upgrade".
    const grants = grantedFeatures(company.featureGrants);

    const [config, preferences, regionalOverride, extensionLinks, businessTemplate] = await Promise.all([
      this.resolver.resolve({ shopId: user.shopId }),
      this.preferences.get(user.id),
      this.preferences.getRegional(user.id),
      // Enabled tenant extensions' entries, already filtered by this user's permissions.
      this.extensions.sidebarLinks(user),
      companyBusinessTemplate(this.prisma, companyId),
    ]);
    const permissions = new Set(user.permissions);
    const isOrgAdmin = ORG_ADMIN_ROLES.has(user.role);

    const modules = {} as MeConfigResponse['modules'];
    const visible = new Set<ModuleKey>();
    for (const key of MODULE_KEYS) {
      const mod = MODULE_REGISTRY[key];
      const resolved = config.modules[key];
      const roleAllows = !mod.requireOrgAdmin || isOrgAdmin;
      const enabled = resolved.enabled && mod.dependsOn.every((dep) => config.modules[dep].enabled);
      const usable = roleAllows && this.registry.isUsable(key, config, company.subscriptionPlan, permissions, grants);
      const blockedBy: ModuleBlock | null = usable
        ? null
        : !enabled
          ? 'config'
          : mod.planGate && !entitledTo(company.subscriptionPlan, mod.planGate, grants)
            ? 'plan'
            : !roleAllows
              ? 'role'
              : 'permission';
      const customFields = (config.customFields[key] ?? [])
        .filter((field) => canReadField(field, user.role))
        .map((field): MeCustomField => {
          const { readRoles: _read, writeRoles: _write, ...rest } = field;
          return { ...rest, writable: canWriteField(field, user.role) };
        });
      modules[key] = {
        usable,
        blockedBy,
        ...(blockedBy === 'plan' && mod.planGate
          ? { requiredPlan: planAllowsFeature(SubscriptionPlan.PRO, mod.planGate) ? ('PRO' as const) : ('PLUS' as const) }
          : {}),
        label: resolved.config.label ?? mod.label,
        app: mod.app,
        alsoInApps: [...mod.alsoInApps],
        config: customFields.length ? { ...resolved.config, customFields } : resolved.config,
      };
      // Same visibility rule as the web sidebar: org admins see every permission-gated
      // link, and plan-gated links stay visible but locked.
      const permitted = !mod.requiredPermission || isOrgAdmin || [mod.requiredPermission, ...mod.orPermissions].some((permission) => permissions.has(permission));
      if (mod.inSidebar && enabled && roleAllows && permitted) visible.add(key);
    }

    const sidebar = SIDEBAR_SECTIONS.map(({ id, title }) => ({
      id,
      title,
      children: [
        ...MODULE_KEYS.filter((key) => visible.has(key) && MODULE_REGISTRY[key].sidebarSection === id).map(
          (key): MeSidebarLink => {
            const mod = MODULE_REGISTRY[key];
            return {
              key,
              label: modules[key].label,
              path: mod.sidebarPath,
              icon: mod.sidebarIcon,
              locked: mod.planGate !== null && !entitledTo(company.subscriptionPlan, mod.planGate, grants),
            };
          },
        ),
        // Extension entries follow the section's modules.
        ...extensionLinks.filter((entry) => entry.section === id).map((entry): MeSidebarLink => ({ ...entry.link, key: entry.link.key as `ext:${string}` })),
      ],
    })).filter((section) => section.children.length > 0);

    const apps = APPS.map(({ id, title }) => ({
      id,
      title,
      usable: appUsable(id, modules, user.permissions ?? []),
    }));

    const policy = company.regionalSettings ?? { locale: 'en-IN', timeZone: 'Asia/Kolkata', accountingCurrency: 'INR', dateStyle: 'medium', numberStyle: 'decimal' };
    const body: MeConfigResponse = {
      version: config.version, modules, apps, sidebar, preferences, businessTemplate,
      regional: { locale: regionalOverride.locale ?? policy.locale, timeZone: regionalOverride.timeZone ?? policy.timeZone, currency: policy.accountingCurrency, dateStyle: policy.dateStyle, numberStyle: policy.numberStyle },
      ...(phoneOff ? { phoneOff } : {}),
      ...(plan ? { plan } : {}),
      // Only the phone app is given `phoneOff`; its plan may be unknown.
      ...(phoneOff ? { serverCan: [...PHONE_ABILITIES, ...(appOrigins().length ? [RESTORE_SIGN_IN] : [])] } : {}),
      ...(mayChangeLogins === undefined ? {} : { mayChangeLogins }),
      // The portal belongs to GST & TDS. That somebody may not open its pages does not close the look-up to them; the end of
      // the plan does, as it does to everything that is sent.
      ...(gstPortal && plan?.state !== 'read_only' && modules.compliance.blockedBy !== 'config' && modules.compliance.blockedBy !== 'plan' ? { gstPortal: true as const } : {}),
    };
    // Hash the whole payload: plan, role or permission changes alter it without a new version.
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
    return { body, etag };
  }

  setPreferences(user: RequestUser, scope: string, prefs: unknown): Promise<UserPreferences> {
    return this.preferences.set(user.id, scope, prefs);
  }
}

/** Whether a user may open an app: its own rule first, then at least one usable module in it. */
/** An app is usable when its access rule allows the user and one of its modules is usable. */
export function appUsable(app: AppId, modules: MeConfigResponse['modules'], permissions: readonly string[]): boolean {
  const needs = APP_ACCESS[app].anyPermission;
  if (needs && !needs.some((p) => holdsPermission(permissions, p))) return false;
  return MODULE_KEYS.some((key) => {
    const mod = modules[key];
    return mod.usable && (mod.app === app || mod.alsoInApps.includes(app));
  });
}
