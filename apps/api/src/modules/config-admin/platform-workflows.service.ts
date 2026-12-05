import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import type { WorkflowGraphDef } from '../../common/workflow-engine/graph/graph-types';
import { WorkflowRegistryService } from '../../common/workflow-engine/graph/workflow-registry.service';
import { effectiveTrigger } from '../../common/workflow-engine/graph/workflow-validation';
import { ActionRegistry } from '../../common/workflow-engine/plugins/action-registry';
import { ConditionRegistry } from '../../common/workflow-engine/plugins/condition-registry';
import { TEMPLATE_FIELDS } from '../../common/workflow-engine/plugins/payload-template';
import { TriggerRegistry } from '../../common/workflow-engine/plugins/trigger-registry';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';

/** What an audit row records as a workflow's state before a change. */
type WorkflowAuditState = { version: number; enabled: boolean };

/** The only action type that sweep carries out; others are logged and skipped. */
const EXECUTED_ACTIONS = new Set(['notify.customer', 'approval']);
const KEY = /^[a-z0-9][a-z0-9-]{1,79}$/;
const KEY_MESSAGE = 'Must be 2-80 lowercase letters, digits or hyphens';

const graphBody = z.object({
  name: z.string().trim().min(1).max(200),
  // Checked against the trigger registry when the graph is published (#190).
  trigger: z.record(z.string(), z.unknown()).optional(),
  nodes: z.array(z.record(z.string(), z.unknown())),
  edges: z.array(z.record(z.string(), z.unknown())),
});
const rollbackBody = z.strictObject({
  version: z.number().int().positive(),
  expectedLatest: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
});
const createBody = graphBody.extend({ key: z.string().regex(KEY, KEY_MESSAGE) });
const cloneBody = z.strictObject({
  targetCompanyId: z.uuid().optional(),
  key: z.string().regex(KEY, KEY_MESSAGE).optional(),
  name: z.string().trim().min(1).max(200).optional(),
});

function parsed<T>(result: { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } }): T {
  if (result.success) return result.data;
  throw new UnprocessableEntityException({
    code: 'WORKFLOW_INVALID',
    message: 'Invalid workflow',
    details: result.error.issues.map((issue) => ({ code: 'SHAPE', message: `${issue.path.join('.')}: ${issue.message}` })),
  });
}

type GraphRow = Prisma.WorkflowGraphGetPayload<{ include: { versions: true } }>;
const LATEST = { versions: { orderBy: { version: 'desc' as const } } };

/**
 * Platform-admin management of a tenant's workflow graphs (#169) over the existing
 * registry and compiler. Every graph is compiled before it is saved, each save is a new
 * immutable version, and running threads stay on the version they started on.
 */
@Injectable()
export class PlatformWorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkflowRegistryService,
    private readonly actions: ActionRegistry,
    private readonly conditions: ConditionRegistry,
    private readonly triggers: TriggerRegistry,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  /** The tenant's graphs, plus the system defaults they can clone or override. */
  list(companyId: string) {
    return this.inTenant(companyId, async () => {
      const rows = await this.prisma.workflowGraph.findMany({
        where: { OR: [{ companyId }, { companyId: null }] },
        include: LATEST,
        orderBy: { key: 'asc' },
      });
      return rows.map((row) => this.view(row));
    });
  }

  create(companyId: string, body: unknown, actor: RequestUser) {
    const input = parsed(createBody.safeParse(body));
    return this.inTenant(companyId, async () => {
      await this.assertKeyFree(companyId, input.key);
      return this.save(companyId, input as unknown as WorkflowGraphDef, actor, 'created', null);
    });
  }

  update(companyId: string, id: string, body: unknown, actor: RequestUser) {
    const input = parsed(graphBody.safeParse(body));
    return this.inTenant(companyId, async () => {
      const graph = await this.ownGraph(companyId, id);
      if (!this.isEnabled(graph)) {
        throw new ConflictException({ code: 'WORKFLOW_DISABLED', message: 'Enable this workflow before changing it: saving would put it live' });
      }
      return this.save(companyId, { ...input, key: graph.key } as unknown as WorkflowGraphDef, actor, 'updated', {
        version: graph.latestVersion,
        enabled: true,
      });
    });
  }

  /**
   * Disabling archives the published versions, so the tenant has no workflow under this key:
   * new runs don't start, and it does not fall back to the system default. Threads already
   * running keep their pinned version, because they load it by number. Enabling publishes the
   * latest version again.
   */
  setEnabled(companyId: string, id: string, enabled: boolean, actor: RequestUser) {
    return this.inTenant(companyId, async () => {
      const graph = await this.ownGraph(companyId, id);
      if (this.isEnabled(graph) !== enabled) {
        await (enabled
          ? this.prisma.workflowVersion.update({ where: { id: graph.versions[0].id }, data: { status: 'PUBLISHED' } })
          : this.prisma.workflowVersion.updateMany({ where: { graphId: graph.id, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } }));
        this.registry.invalidateCache();
        await this.audit(actor, companyId, graph.id, graph.key, enabled ? 'enabled' : 'disabled', graph.latestVersion, {
          version: graph.latestVersion,
          enabled: !enabled,
        });
      }
      return this.view(await this.findGraph(graph.id));
    });
  }

  /** Copies the latest version of a graph, or a system default, into this or another company. */
  async clone(companyId: string, id: string, body: unknown, actor: RequestUser) {
    const input = parsed(cloneBody.safeParse(body ?? {}));
    const source = await this.inTenant(companyId, async () => {
      const graph = await this.prisma.workflowGraph.findFirst({
        where: { id, OR: [{ companyId }, { companyId: null }] },
        include: LATEST,
      });
      if (!graph || graph.versions.length === 0) throw new NotFoundException('Workflow not found');
      return graph;
    });
    const targetId = input.targetCompanyId ?? companyId;
    const key = input.key ?? source.key;
    return this.inTenant(targetId, async () => {
      await this.assertKeyFree(targetId, key);
      const document = source.versions[0].document as unknown as WorkflowGraphDef;
      const { trigger, ...rest } = { ...document, key, name: input.name ?? source.name };
      // A trigger tied to the source's key (invoice.due runs "invoice-dunning") cannot start a copy under another key.
      const tiedTo = typeof trigger?.type === 'string' ? this.triggers.get(trigger.type)?.workflowKey : undefined;
      const def: WorkflowGraphDef = tiedTo && tiedTo !== key ? rest : { ...rest, ...(trigger ? { trigger } : {}) };
      return this.save(targetId, def, actor, `cloned from ${source.key}`, null);
    });
  }

  /** Every saved version of one of the tenant's workflows, newest first (documents are immutable). */
  versions(companyId: string, id: string) {
    return this.inTenant(companyId, async () => {
      const graph = await this.ownGraph(companyId, id);
      return {
        id: graph.id,
        key: graph.key,
        latestVersion: graph.latestVersion,
        enabled: this.isEnabled(graph),
        versions: graph.versions.map((v) => ({ version: v.version, status: v.status, publishedAt: v.publishedAt, createdAt: v.createdAt, nodes: Array.isArray((v.document as { nodes?: unknown[] })?.nodes) ? (v.document as { nodes: unknown[] }).nodes.length : 0 })),
      };
    });
  }

  /**
   * Rollback (Control Center release 7): publishes an older version's document again as a new
   * version, after the same compile and checks as any save, so the history only grows and running
   * threads keep theirs. `expectedLatest` is the version the admin was looking at: if someone saved
   * meanwhile, or the same rollback is sent twice, it is refused instead of applied again.
   */
  rollback(companyId: string, id: string, body: unknown, actor: RequestUser) {
    const input = parsed(rollbackBody.safeParse(body));
    return this.inTenant(companyId, async () => {
      const graph = await this.ownGraph(companyId, id);
      if (!this.isEnabled(graph)) {
        throw new ConflictException({ code: 'WORKFLOW_DISABLED', message: 'Enable this workflow before rolling it back: publishing would put it live' });
      }
      if (graph.latestVersion !== input.expectedLatest) {
        throw new ConflictException({ code: 'WORKFLOW_CHANGED', message: `The workflow is now at version ${graph.latestVersion}. Reload and choose again.` });
      }
      const target = graph.versions.find((v) => v.version === input.version);
      if (!target) throw new NotFoundException('That version does not exist');
      if (target.version === graph.latestVersion) throw new ConflictException({ code: 'WORKFLOW_SAME_VERSION', message: 'That is already the current version.' });
      const document = target.document as unknown as WorkflowGraphDef;
      const published = await this.registry.publish(companyId, { ...document, key: graph.key });
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_workflow_rollback',
        entityType: 'WorkflowGraph',
        entityId: graph.id,
        recordCode: graph.key,
        reason: input.reason,
        oldValues: { version: graph.latestVersion },
        extra: { restoredFrom: target.version, version: published.version },
      });
      return { ...this.view(await this.findGraph(published.graphId)), restoredFrom: target.version, warnings: this.warnings(document) };
    });
  }

  private async save(companyId: string, def: WorkflowGraphDef, actor: RequestUser, change: string, before: WorkflowAuditState | null) {
    // The registry checks the graph, its actions and conditions, and its connections, as on every publish path.
    const published = await this.registry.publish(companyId, def);
    await this.audit(actor, companyId, published.graphId, def.key, change, published.version, before);
    return { ...this.view(await this.findGraph(published.graphId)), warnings: this.warnings(def) };
  }

  /** What a valid graph won't do once saved, so nobody discovers it in production. */
  private warnings(def: WorkflowGraphDef): string[] {
    const warnings: string[] = [];
    const trigger = effectiveTrigger(def, this.triggers);
    if (!trigger) {
      warnings.push('This workflow names no trigger, so nothing starts it. It can be simulated. Triggers: GET …/workflows/triggers.');
    } else if (!trigger.executable) {
      warnings.push(`The "${trigger.type}" trigger is not wired yet, so nothing starts this workflow. It can be simulated.`);
    }
    for (const node of def.nodes) {
      const type = node.action?.type;
      if (!type || EXECUTED_ACTIONS.has(type)) continue;
      if (!this.actions.isExecutable(type)) {
        warnings.push(`Node "${node.key}": the "${type}" action is not implemented yet and does nothing when this runs.`);
      } else {
        warnings.push(
          `Node "${node.key}": "${type}" runs as a connector, only once the platform enables connectors for this company, and is rate limited and audited (#190).`,
        );
      }
    }
    return warnings;
  }

  /** Every condition a workflow node can use, with its version and parameters (#190). */
  conditionCatalog() {
    return this.conditions.describe();
  }

  /** Every field a webhook body template may use (#195). */
  fieldCatalog() {
    return Object.entries(TEMPLATE_FIELDS).map(([field, description]) => ({ field, description }));
  }

  /** Every trigger a workflow can start on: its version and parameters, the key it starts, and whether it is wired yet (#190). */
  triggerCatalog() {
    return this.triggers.describe();
  }

  /** Every action a workflow node can use: what kind it is and whether it actually runs (#190). */
  actionCatalog() {
    return this.actions.describe().map((a) => ({
      ...a,
      kind: a.type === 'approval' ? 'approval' : a.type.startsWith('notify.') ? 'message' : 'connector',
    }));
  }

  private isEnabled(graph: GraphRow): boolean {
    return graph.versions.some((version) => version.status === 'PUBLISHED');
  }

  private view(graph: GraphRow) {
    const latest = graph.versions[0];
    return {
      id: graph.id,
      key: graph.key,
      name: graph.name,
      isSystem: graph.companyId === null,
      enabled: this.isEnabled(graph),
      latestVersion: graph.latestVersion,
      document: latest?.document ?? null,
      updatedAt: graph.updatedAt,
    };
  }

  private findGraph(id: string): Promise<GraphRow> {
    return this.prisma.workflowGraph.findUniqueOrThrow({ where: { id }, include: LATEST });
  }

  /** System defaults aren't the tenant's to change: clone one instead. */
  private async ownGraph(companyId: string, id: string): Promise<GraphRow> {
    const graph = await this.prisma.workflowGraph.findFirst({ where: { id, companyId }, include: LATEST });
    if (!graph) throw new NotFoundException('Workflow not found');
    return graph;
  }

  private async assertKeyFree(companyId: string, key: string): Promise<void> {
    if (await this.prisma.workflowGraph.findFirst({ where: { companyId, key }, select: { id: true } })) {
      throw new ConflictException({ code: 'WORKFLOW_EXISTS', message: `This company already has a workflow "${key}"; choose another key or update it` });
    }
  }

  /** `before` is null for a new graph (create, clone); versions are immutable, so a number identifies the document. */
  private audit(
    actor: RequestUser,
    companyId: string,
    graphId: string,
    key: string,
    change: string,
    version: number,
    before: WorkflowAuditState | null,
  ) {
    return this.platformAudit.logPlatformAction({
      userId: actor.id,
      adminEmail: actor.email,
      companyId,
      action: 'platform_workflow_set',
      entityType: 'WorkflowGraph',
      entityId: graphId,
      recordCode: key,
      oldValues: { value: before },
      extra: { change, version, enabled: change !== 'disabled' },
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
