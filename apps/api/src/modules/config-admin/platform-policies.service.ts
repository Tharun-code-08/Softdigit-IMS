import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { NotificationPolicy } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PolicyService, type PolicyInput } from '../../common/workflow-engine/policy/policy.service';
import {
  actionIssues,
  conditionIssues,
  isPolicyScope,
  POLICY_SCOPES,
  type PolicyIssue,
  type PolicyScope,
} from '../../common/workflow-engine/policy/policy-vocabulary';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';

const FIELDS = ['name', 'scope', 'enabled', 'priority', 'condition', 'action'] as const;
const MAX_NAME = 120;
const MAX_PRIORITY = 100_000;
/** Spacing between priorities written by a reorder, so one rule can later go between two. */
const ORDER_STEP = 10;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function refuse(issues: PolicyIssue[]): never {
  throw new UnprocessableEntityException({
    code: 'POLICY_INVALID',
    message: `Cannot save policy: it has ${issues.length} error(s)`,
    details: issues,
  });
}

/**
 * Platform-admin CRUD over a tenant's policy rules (#170), on the existing
 * engine. Bodies are checked against the policy vocabulary, so a rule the
 * engine would never apply is refused rather than stored.
 */
@Injectable()
export class PlatformPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  list(companyId: string) {
    return this.inTenant(companyId, () => this.policies.list(companyId));
  }

  create(companyId: string, body: unknown, actor: RequestUser) {
    const input = this.parse(body, true) as PolicyInput;
    return this.inTenant(companyId, async () => {
      const row = await this.policies.create(companyId, input);
      await this.audit(actor, companyId, row, 'created', null);
      return row;
    });
  }

  update(companyId: string, id: string, body: unknown, actor: RequestUser) {
    const patch = this.parse(body, false);
    return this.inTenant(companyId, async () => {
      const before = await this.find(companyId, id);
      // Re-check the rule only when this changes it, so a rule stored before this API
      // (through the tenant API's looser checks) can still be renamed or disabled.
      if ('condition' in patch || 'action' in patch || 'scope' in patch) {
        this.check({ scope: before.scope, condition: before.condition, action: before.action, ...patch });
      }
      const row = await this.policies.update(companyId, id, patch);
      await this.audit(actor, companyId, row, 'updated', before);
      return row;
    });
  }

  remove(companyId: string, id: string, actor: RequestUser) {
    return this.inTenant(companyId, async () => {
      const before = await this.find(companyId, id);
      const result = await this.policies.remove(companyId, id);
      await this.audit(actor, companyId, before, 'deleted', before);
      return result;
    });
  }

  /**
   * Sets evaluation order: `ids` lists every one of the company's policies once,
   * first evaluated (lowest priority number, wins a conflict) first.
   */
  reorder(companyId: string, body: unknown, actor: RequestUser) {
    const ids = isObject(body) && Array.isArray(body.ids) ? body.ids : null;
    if (!ids || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) {
      refuse([{ path: 'ids', code: 'BAD_ORDER', message: 'ids must be a list of distinct policy ids' }]);
    }
    return this.inTenant(companyId, async () => {
      const current = await this.policies.list(companyId);
      const known = new Set(current.map((p) => p.id));
      const missing = current.filter((p) => !ids.includes(p.id)).map((p) => p.id);
      const unknown = (ids as string[]).filter((id) => !known.has(id));
      if (missing.length || unknown.length) {
        refuse([
          ...missing.map((id) => ({ path: 'ids', code: 'MISSING', message: `Policy ${id} is not in the order` })),
          ...unknown.map((id) => ({ path: 'ids', code: 'UNKNOWN', message: `Policy ${id} does not belong to this company` })),
        ]);
      }
      await this.prisma.$transaction(
        (ids as string[]).map((id, i) =>
          this.prisma.notificationPolicy.update({ where: { id }, data: { priority: (i + 1) * ORDER_STEP } }),
        ),
      );
      await this.policies.invalidate(companyId);
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_policy_set',
        entityType: 'NotificationPolicy',
        entityId: companyId,
        oldValues: { order: current.map((p) => p.id) },
        extra: { change: 'reordered', order: ids },
      });
      return this.policies.list(companyId);
    });
  }

  /** The body's own fields, each checked; on create the required ones must be there. */
  private parse(body: unknown, creating: boolean): Partial<PolicyInput> {
    if (!isObject(body)) refuse([{ path: '', code: 'NOT_AN_OBJECT', message: 'Body must be an object' }]);
    const issues: PolicyIssue[] = Object.keys(body)
      .filter((k) => !(FIELDS as readonly string[]).includes(k))
      .map((k) => ({ path: k, code: 'UNKNOWN_KEY', message: `Unknown field; use ${FIELDS.join(', ')}` }));
    const out: Record<string, unknown> = {};
    for (const key of FIELDS) if (key in body) out[key] = body[key];
    if (creating) {
      out.scope ??= 'dunning';
      for (const key of ['name', 'condition', 'action'] as const) {
        if (!(key in out)) issues.push({ path: key, code: 'REQUIRED', message: 'Required' });
      }
    }
    if ('name' in out && (typeof out.name !== 'string' || !out.name.trim() || out.name.length > MAX_NAME)) {
      issues.push({ path: 'name', code: 'BAD_VALUE', message: `A non-empty name of at most ${MAX_NAME} characters` });
    }
    if ('enabled' in out && typeof out.enabled !== 'boolean') {
      issues.push({ path: 'enabled', code: 'BAD_VALUE', message: 'Must be true or false' });
    }
    if ('priority' in out && !(Number.isInteger(out.priority) && (out.priority as number) >= 0 && (out.priority as number) <= MAX_PRIORITY)) {
      issues.push({ path: 'priority', code: 'BAD_VALUE', message: `A whole number from 0 to ${MAX_PRIORITY}; lower runs first and wins` });
    }
    if (issues.length) refuse(issues);
    // On update, the rule is checked in update(), against the stored row for the parts not sent.
    if (creating) this.check(out);
    if (typeof out.name === 'string') out.name = out.name.trim();
    return out as Partial<PolicyInput>;
  }

  private check(p: { scope?: unknown; condition?: unknown; action?: unknown }) {
    const issues: PolicyIssue[] = [];
    if (!isPolicyScope(p.scope)) {
      issues.push({ path: 'scope', code: 'UNKNOWN_SCOPE', message: `Only ${POLICY_SCOPES.join(', ')} is evaluated` });
    } else {
      issues.push(...conditionIssues(p.scope as PolicyScope, p.condition));
    }
    issues.push(...actionIssues(p.action));
    if (issues.length) refuse(issues);
  }

  private async find(companyId: string, id: string): Promise<NotificationPolicy> {
    const row = (await this.policies.list(companyId)).find((p) => p.id === id);
    if (!row) throw new NotFoundException('Policy not found');
    return row;
  }

  private audit(actor: RequestUser, companyId: string, row: NotificationPolicy, change: string, before: NotificationPolicy | null) {
    return this.platformAudit.logPlatformAction({
      userId: actor.id,
      adminEmail: actor.email,
      companyId,
      action: 'platform_policy_set',
      entityType: 'NotificationPolicy',
      entityId: row.id,
      recordCode: row.name,
      // Always present, null for a new rule, so every audit row has a before and an after.
      oldValues: { policy: before as unknown as Record<string, unknown> | null },
      extra: { change, policy: change === 'deleted' ? null : row },
    });
  }

  /** Runs `work` as the target company, so RLS scopes every query to it. */
  private inTenant<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) throw new NotFoundException('Company not found');
      return work();
    });
  }
}
