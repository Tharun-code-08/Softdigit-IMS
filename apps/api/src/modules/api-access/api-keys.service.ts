import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { resolveRequestUser } from '../../common/auth/membership-resolver';
import { holdsPermission, isSystemPermission, withComplianceTwins } from '../../common/auth/permission-catalog';
import { narrowPermissions } from '../../common/auth/shop-permissions';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { OWNER_GRANTED_PERMISSIONS } from '../../common/auth/permission-catalog';
import { AuditService } from '../audit/audit.service';
import { SecurityAlertsService } from '../auth/security-alerts.service';
import { withWorkingShop } from '../auth/strategies/jwt.strategy';
import { generateApiKey, hashApiKey, looksLikeApiKey } from './api-key-format';

/**
 * Permissions a key can never carry: managing people, roles, security, billing, onboarding, keys and integrations, and
 * reading the audit trail. A leaked key must not be able to give itself more, lock anyone out or cover its tracks.
 * Staff records, salaries and payroll are personal data that no outside system needs.
 */
export const API_KEY_DENIED_PERMISSIONS: readonly string[] = ['user:manage', 'roles:manage', 'security:manage', 'billing:manage', 'api:manage', 'audit_log:read', 'onboarding:manage', 'employee:read', 'employee:write', ...OWNER_GRANTED_PERMISSIONS];
/** Most active (not revoked, not expired) keys a company may have. */
export const API_KEY_LIMIT = 25;
/** Longest a key may be valid for. */
export const API_KEY_MAX_DAYS = 730;
/** How often a key's last use is written (at most once a minute per key). */
const LAST_USED_EVERY_MS = 60_000;

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  permissions: string[];
  createdAt: string;
  createdBy: { id: string; name: string; email: string };
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokedBy: { id: string; name: string } | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
};

const VIEW_SELECT = {
  id: true,
  name: true,
  prefix: true,
  permissions: true,
  createdAt: true,
  expiresAt: true,
  lastUsedAt: true,
  lastUsedIp: true,
  revokedAt: true,
  createdBy: { select: { id: true, name: true, email: true } },
  revokedBy: { select: { id: true, name: true } },
} as const;

type ViewRow = {
  id: string;
  name: string;
  prefix: string;
  permissions: string[];
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  lastUsedIp: string | null;
  revokedAt: Date | null;
  createdBy: { id: string; name: string; email: string };
  revokedBy: { id: string; name: string } | null;
};

function view(row: ViewRow, now = new Date()): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    permissions: row.permissions,
    createdAt: row.createdAt.toISOString(),
    createdBy: { id: row.createdBy.id, name: row.createdBy.name, email: row.createdBy.email },
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: row.lastUsedIp,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedBy: row.revokedBy ? { id: row.revokedBy.id, name: row.revokedBy.name } : null,
    status: row.revokedAt ? 'REVOKED' : row.expiresAt && row.expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : 'ACTIVE',
  };
}

/** What a key may be given by this person: their own permissions, less those no key may carry. */
export function grantablePermissions(actor: Pick<RequestUser, 'permissions'>, catalogue: readonly string[]): string[] {
  return catalogue.filter((p) => !API_KEY_DENIED_PERMISSIONS.includes(p) && holdsPermission(actor.permissions, p));
}

/**
 * B6.2a: tenant API keys. A key acts as the person who created it, limited to the permissions chosen for it; on every
 * request it is checked again against what that person may still do (a person removed or narrowed takes their keys
 * with them). Only a hash is stored; the key is shown once.
 */
@Injectable()
export class ApiKeysService {
  private readonly logger = new Logger(ApiKeysService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleAccessService,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
  ) {}

  async list(actor: RequestUser): Promise<ApiKeyView[]> {
    const companyId = requireCompanyId(actor);
    const rows = await this.prisma.apiKey.findMany({ where: { companyId }, select: VIEW_SELECT, orderBy: [{ revokedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }] });
    const now = new Date();
    return rows.map((r) => view(r, now));
  }

  /** Makes a key for the actor. Returns it with the key itself, which is never shown again. */
  async create(actor: RequestUser, input: { name: string; permissions: string[]; expiresAt?: string | null }): Promise<ApiKeyView & { key: string }> {
    const companyId = requireCompanyId(actor);
    if (actor.apiKeyId) throw new ForbiddenException('An API key cannot create API keys');
    if (actor.supportSessionId) throw new ForbiddenException('API keys cannot be created in a support session');
    const name = input.name.trim();
    if (!name) throw new BadRequestException('Give the key a name');
    const permissions = [...new Set(input.permissions.map((p) => p.trim()).filter(Boolean))].sort();
    if (!permissions.length) throw new BadRequestException('Choose at least one permission for the key');
    const unknown = permissions.filter((p) => !isSystemPermission(p));
    if (unknown.length) throw new BadRequestException(`Unknown permissions: ${unknown.join(', ')}`);
    const denied = permissions.filter((p) => API_KEY_DENIED_PERMISSIONS.includes(p));
    if (denied.length) throw new BadRequestException(`An API key cannot carry: ${denied.join(', ')}`);
    const beyond = permissions.filter((p) => !holdsPermission(actor.permissions, p));
    if (beyond.length) throw new ForbiddenException(`You can only give a key permissions you hold yourself: ${beyond.join(', ')}`);
    const now = new Date();
    let expiresAt: Date | null = null;
    if (input.expiresAt) {
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) throw new BadRequestException('The expiry date is not a valid date');
      if (expiresAt.getTime() <= now.getTime()) throw new BadRequestException('The expiry must be in the future');
      if (expiresAt.getTime() > now.getTime() + API_KEY_MAX_DAYS * 86_400_000) throw new BadRequestException(`A key can be valid for at most ${API_KEY_MAX_DAYS} days`);
    }
    const active = await this.prisma.apiKey.count({ where: { companyId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
    if (active >= API_KEY_LIMIT) throw new BadRequestException(`A company can have at most ${API_KEY_LIMIT} active API keys; revoke one first`);

    const { key, prefix, hash } = generateApiKey();
    const row = await this.prisma.apiKey.create({ data: { companyId, name: name.slice(0, 80), prefix, keyHash: hash, permissions, createdById: actor.id, expiresAt }, select: VIEW_SELECT });
    await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.API_KEY_CREATED, entityType: 'ApiKey', entityId: row.id, newValues: { name: row.name, prefix, permissions, expiresAt: expiresAt?.toISOString() ?? null } });
    // A key acts as its creator, so the creator hears about every new one (a stolen session could make one).
    void this.securityAlerts?.notify(actor.id, 'api_key_created', {}, { apiKeyName: row.name });
    return { ...view(row, now), key };
  }

  /** Revokes a key of the company (anyone who manages API access may revoke any of them). */
  async revoke(actor: RequestUser, id: string): Promise<ApiKeyView> {
    const companyId = requireCompanyId(actor);
    if (actor.apiKeyId) throw new ForbiddenException('An API key cannot revoke API keys');
    const existing = await this.prisma.apiKey.findFirst({ where: { id, companyId }, select: { id: true, revokedAt: true, prefix: true, name: true } });
    if (!existing) throw new NotFoundException('API key not found');
    if (!existing.revokedAt) {
      await this.prisma.apiKey.updateMany({ where: { id, companyId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: actor.id } });
      await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.API_KEY_REVOKED, entityType: 'ApiKey', entityId: id, oldValues: { name: existing.name, prefix: existing.prefix } });
    }
    const row = await this.prisma.apiKey.findFirstOrThrow({ where: { id, companyId }, select: VIEW_SELECT });
    return view(row);
  }

  /**
   * The person a key acts as, for this request: the creator as they are now in the key's company, with only the key's
   * permissions that they still hold (also within any shop where a role narrows them). Runs before the tenant is known,
   * so with system access. Any failure is a plain 401 that says nothing about which part failed.
   */
  async authenticate(rawKey: string, req: { headers?: Record<string, unknown>; ip?: string }): Promise<RequestUser> {
    if (!looksLikeApiKey(rawKey)) throw new UnauthorizedException('Invalid API key');
    if (req.headers?.['x-support-session-id']) throw new UnauthorizedException('API keys cannot be used with a support session');
    const user = await TenantContext.runWithSystemAccess(async () => {
      const key = await this.prisma.apiKey.findUnique({
        where: { keyHash: hashApiKey(rawKey) },
        select: { id: true, companyId: true, permissions: true, expiresAt: true, revokedAt: true, lastUsedAt: true, createdBy: { include: { role: true } } },
      });
      const now = new Date();
      if (!key || key.revokedAt || (key.expiresAt && key.expiresAt.getTime() <= now.getTime())) return null;
      const creator = key.createdBy;
      if (!creator.isActive || creator.onboardingRequired) return null;
      if (!(await this.modules.isEnabled(key.companyId, null, 'api-access'))) return null;
      const resolved = await resolveRequestUser(this.prisma, creator, key.companyId);
      if (!resolved || resolved.companyId !== key.companyId) return null;
      if (!key.lastUsedAt || now.getTime() - key.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) this.touch(key.id, now, req.ip);
      // A key made before Compliance had its own permissions keeps reaching GST and TDS (see COMPLIANCE_TWIN_OF).
      const allowed = withComplianceTwins(key.permissions).filter((p) => !API_KEY_DENIED_PERMISSIONS.includes(p));
      const shopPermissions = resolved.shopPermissions ? Object.fromEntries(Object.entries(resolved.shopPermissions).map(([shopId, perms]) => [shopId, narrowPermissions(perms, allowed)])) : undefined;
      return {
        ...resolved,
        permissions: narrowPermissions(resolved.permissions, allowed),
        ...(shopPermissions ? { shopPermissions } : {}),
        apiKeyId: key.id,
        // A key has only the rights named on it, never what its creator is.
        isHr: undefined,
        seesPay: undefined,
      } satisfies RequestUser;
    });
    if (!user) throw new UnauthorizedException('Invalid API key');
    return withWorkingShop(user, req.headers?.['x-shop-id']);
  }

  /** Records a key's use (at most once a minute), without holding up the request. */
  private touch(id: string, now: Date, ip?: string) {
    const before = new Date(now.getTime() - LAST_USED_EVERY_MS);
    void TenantContext.runWithSystemAccess(() =>
      this.prisma.apiKey.updateMany({ where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: before } }] }, data: { lastUsedAt: now, lastUsedIp: ip?.slice(0, 64) ?? null } }),
    ).catch((err) => this.logger.warn(`Could not record the use of API key ${id}: ${err instanceof Error ? err.message : String(err)}`));
  }
}
