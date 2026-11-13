import { aKind } from '@/common/integrations/connection-kinds';
import { ConflictException, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { ActionRegistry } from '../plugins/action-registry';
import { ConditionRegistry } from '../plugins/condition-registry';
import { TriggerRegistry } from '../plugins/trigger-registry';
import { approvalGateErrors, compileWorkflow } from './workflow-compiler';
import { CompileError, CompiledWorkflow, WorkflowGraphDef } from './graph-types';
import { SYSTEM_WORKFLOWS } from './default-workflows';
import { ACTION_CONNECTION_KIND, connectionUses, workflowNodeErrors, workflowTriggerErrors } from './workflow-validation';

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function invalid(def: WorkflowGraphDef, errors: readonly CompileError[], summary = `it has ${errors.length} error(s)`) {
  return new UnprocessableEntityException({
    code: 'WORKFLOW_INVALID',
    message: `Cannot publish workflow "${String(def?.key)}": ${summary}`,
    details: errors,
  });
}

export interface PublishedWorkflow {
  readonly graphId: string;
  readonly version: number;
  readonly workflow: CompiledWorkflow;
}

/**
 * Registry + versioning for workflow graphs (Plan §6, §"Workflow Versioning").
 *
 * Publishing compiles the authored graph and, only if it is valid, writes an
 * immutable {@link WorkflowVersion} row (status PUBLISHED) plus denormalised
 * {@link WorkflowNode} rows, and bumps the graph's latestVersion. Existing
 * versions are never mutated, so running threads pinned to an older version are
 * unaffected — the core §6 guarantee.
 *
 * Resolution is tenant-first: a company's own published graph wins, otherwise
 * the system default (companyId = null) applies.
 */
@Injectable()
export class WorkflowRegistryService {
  private readonly logger = new Logger(WorkflowRegistryService.name);
  private static readonly CACHE_TTL_MS = 60_000;
  /** Tries before a unique-key race on publish is reported as 409. */
  private static readonly PUBLISH_ATTEMPTS = 2;
  private readonly publishedCache = new Map<string, { at: number; value: PublishedWorkflow | null }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly actions: ActionRegistry,
    private readonly conditions: ConditionRegistry,
    private readonly triggers: TriggerRegistry,
  ) {}

  /** Validate an authored graph without persisting it. The studio uses this
   * before save so compiler/plugin/connection failures are shown inline. */
  async validate(companyId: string, def: WorkflowGraphDef) {
    const compiled = compileWorkflow(def);
    const errors: CompileError[] = compiled.ok ? [] : [...compiled.errors];
    if (Array.isArray((def as unknown as { nodes?: unknown })?.nodes) && Array.isArray((def as unknown as { edges?: unknown })?.edges)) {
      errors.push(
        ...workflowTriggerErrors(def, this.triggers),
        ...approvalGateErrors(def),
        ...workflowNodeErrors(def, { actions: this.actions, conditions: this.conditions }),
      );
    }
    if (errors.length === 0) {
      try {
        await this.assertConnectionsExist(companyId, def);
      } catch (error) {
        const response = error instanceof UnprocessableEntityException ? error.getResponse() : null;
        const details = response && typeof response === 'object' && Array.isArray((response as { details?: unknown }).details)
          ? (response as { details: CompileError[] }).details
          : [{ code: 'CONNECTION_VALIDATION', message: error instanceof Error ? error.message : 'Connection validation failed' }];
        errors.push(...details);
      }
    }
    return { valid: errors.length === 0, errors, compiled: compiled.ok ? compiled.workflow : null };
  }

  catalog() {
    return { actions: this.actions.describe(), conditions: this.conditions.describe(), triggers: this.triggers.describe() };
  }

  /** Version metadata is tenant scoped; documents are only returned by getVersion. */
  async listVersions(companyId: string, key: string) {
    const graph = await this.prisma.workflowGraph.findFirst({ where: { companyId, key }, include: { versions: { orderBy: { version: 'desc' }, select: { id: true, version: true, status: true, publishedAt: true, createdAt: true } } } });
    return graph ? { graphId: graph.id, key: graph.key, name: graph.name, latestVersion: graph.latestVersion, versions: graph.versions } : null;
  }

  /** Clone an immutable source version into a new tenant version. */
  async clone(companyId: string, key: string, version: number, newKey?: string) {
    const sourceGraph = (await this.prisma.workflowGraph.findFirst({ where: { companyId, key } }))
      ?? (await this.prisma.workflowGraph.findFirst({ where: { companyId: null, key } }));
    if (!sourceGraph) return null;
    const source = await this.prisma.workflowVersion.findUnique({ where: { graphId_version: { graphId: sourceGraph.id, version } } });
    if (!source) return null;
    const def = { ...(source.document as unknown as WorkflowGraphDef), key: newKey?.trim() || key };
    return this.publish(companyId, def);
  }

  /** Seed/refresh the system default graphs. Idempotent; safe on every boot. */
  async seedSystemWorkflows(): Promise<void> {
    for (const def of SYSTEM_WORKFLOWS) {
      const existing = await this.prisma.workflowGraph.findFirst({
        where: { companyId: null, key: def.key },
        include: { versions: { where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, take: 1 } },
      });
      // Only (re)publish the system default when it is absent — never clobber a
      // published version, to honour immutability.
      if (existing && existing.versions.length > 0) continue;
      await this.publish(null, def);
      this.logger.log(`Seeded system workflow "${def.key}".`);
    }
  }

  /**
   * Compile, check and publish a new immutable version of a graph. Every path
   * that publishes comes through here: the tenant route, the platform admin's
   * routes and the system defaults.
   *
   * A graph that does not compile, has an approval with no gate, names a
   * trigger, action or condition this release does not have (or parameters or a
   * version outside its contract), carries a plaintext credential, or names a
   * connection its company does not have or one of the wrong kind, is refused with 422 WORKFLOW_INVALID
   * and every error found. Concurrent publishes of one graph are serialised by the row lock the
   * version increment takes; a unique-key race that still slips through (two
   * first publishes both creating the graph row) is retried once, then reported
   * as 409 WORKFLOW_PUBLISH_CONFLICT.
   */
  async publish(companyId: string | null, def: WorkflowGraphDef): Promise<PublishedWorkflow> {
    const compiled = compileWorkflow(def);
    if (!compiled.ok) throw invalid(def, compiled.errors);

    const errors = [
      ...workflowTriggerErrors(def, this.triggers),
      ...approvalGateErrors(def),
      ...workflowNodeErrors(def, { actions: this.actions, conditions: this.conditions }),
    ];
    if (errors.length) throw invalid(def, errors);
    await this.assertConnectionsExist(companyId, def);

    let published: PublishedWorkflow | undefined;
    for (let attempt = 1; !published; attempt++) {
      try {
        published = await this.writeVersion(companyId, def, compiled.workflow);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        if (attempt >= WorkflowRegistryService.PUBLISH_ATTEMPTS) {
          throw new ConflictException({
            code: 'WORKFLOW_PUBLISH_CONFLICT',
            message: `Workflow "${def.key}" was published concurrently; retry`,
          });
        }
        this.logger.warn(`publish of "${def.key}" hit a unique-key race; retrying`);
      }
    }
    // A new version invalidates every cached resolution (tenants may fall back
    // to a system default that just changed).
    this.publishedCache.clear();
    return published;
  }

  /**
   * Every connection a webhook or email node names must exist for this company, looked up
   * under the caller's tenant context, and be of the kind the node's action reaches.
   * Connections belong to a company, so a system default, which runs for every tenant,
   * cannot name one.
   */
  private async assertConnectionsExist(companyId: string | null, def: WorkflowGraphDef): Promise<void> {
    const uses = connectionUses(def);
    const names = [...new Set(uses.map((u) => u.name))];
    if (!names.length) return;
    if (companyId === null) {
      throw invalid(
        def,
        names.map((name) => ({ code: 'UNKNOWN_CONNECTION', message: `A system workflow cannot use connection ${name}: connections belong to a company` })),
        'a system workflow cannot use a connection',
      );
    }
    const found = await this.prisma.integrationConnection.findMany({ where: { companyId, name: { in: names } }, select: { name: true, kind: true } });
    const missing = names.filter((name) => !found.some((row) => row.name === name));
    if (missing.length) {
      throw invalid(
        def,
        missing.map((name) => ({ code: 'UNKNOWN_CONNECTION', message: `No connection named ${name}` })),
        `unknown connection(s) ${missing.join(', ')}`,
      );
    }
    // A webhook posts to a REST API and an email leaves through a mail server; a Shopify connection is only for the Shopify adapter.
    const wrongKind = uses.flatMap((use) => {
      const row = found.find((r) => r.name === use.name)!;
      const wanted = ACTION_CONNECTION_KIND[use.action];
      return row.kind === wanted.kind ? [] : [{ ...row, needs: wanted.needs }];
    });
    if (wrongKind.length) {
      throw invalid(
        def,
        wrongKind.map((row) => ({ code: 'CONNECTION_KIND', message: `Connection ${row.name} is ${aKind(row.kind)} connection; ${row.needs}` })),
        `connection(s) of the wrong kind: ${[...new Set(wrongKind.map((r) => r.name))].join(', ')}`,
      );
    }
  }

  private writeVersion(companyId: string | null, def: WorkflowGraphDef, workflow: CompiledWorkflow): Promise<PublishedWorkflow> {
    return this.prisma.$transaction(async (tx) => {
      // findFirst + create rather than upsert: the composite unique (companyId,
      // key) can't be used as a where-unique when companyId is null (system
      // default graphs), which Prisma types as non-nullable.
      const graph =
        (await tx.workflowGraph.findFirst({ where: { companyId, key: def.key } })) ??
        (await tx.workflowGraph.create({
          data: { companyId, key: def.key, name: def.name, latestVersion: 0 },
        }));
      // Increment first: the UPDATE locks the graph row, so a concurrent publish
      // waits here and then reads the committed number instead of reusing it.
      const { latestVersion: version } = await tx.workflowGraph.update({
        where: { id: graph.id },
        data: { latestVersion: { increment: 1 }, name: def.name },
        select: { latestVersion: true },
      });

      const created = await tx.workflowVersion.create({
        data: {
          graphId: graph.id,
          version,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          document: def as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.workflowNode.createMany({
        data: def.nodes.map((n) => ({
          versionId: created.id,
          nodeKey: n.key,
          kind: n.kind,
          config: n as unknown as Prisma.InputJsonValue,
        })),
      });

      return { graphId: graph.id, version, workflow };
    });
  }

  /** For a change other than publishing, such as disabling a graph. Other instances catch up within the TTL. */
  invalidateCache(): void {
    this.publishedCache.clear();
  }

  /** Resolve the currently-published workflow for a tenant (falls back to system). */
  async getPublished(companyId: string, key: string): Promise<PublishedWorkflow | null> {
    // Compiled-workflow cache (Plan §10 "Caching"): the published graph changes
    // only on publish, but is read on every dunning tick — cache the compiled
    // result briefly. publish() clears the cache for its key.
    const cacheKey = `${companyId}:${key}`;
    const hit = this.publishedCache.get(cacheKey);
    if (hit && Date.now() - hit.at < WorkflowRegistryService.CACHE_TTL_MS) return hit.value;

    const graph =
      (await this.loadGraphWithLatest(companyId, key)) ?? (await this.loadGraphWithLatest(null, key));
    const value = !graph || graph.versions.length === 0 ? null : this.toPublished(graph.id, graph.versions[0]);
    this.publishedCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  /** Load a specific pinned version (for a running thread). */
  async getVersion(companyId: string, key: string, version: number): Promise<PublishedWorkflow | null> {
    const graph =
      (await this.prisma.workflowGraph.findFirst({ where: { companyId, key } })) ??
      (await this.prisma.workflowGraph.findFirst({ where: { companyId: null, key } }));
    if (!graph) return null;
    const row = await this.prisma.workflowVersion.findUnique({
      where: { graphId_version: { graphId: graph.id, version } },
    });
    if (!row) return null;
    return this.toPublished(graph.id, row);
  }

  private async loadGraphWithLatest(companyId: string | null, key: string) {
    return this.prisma.workflowGraph.findFirst({
      where: { companyId, key },
      include: { versions: { where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, take: 1 } },
    });
  }

  private toPublished(graphId: string, row: { version: number; document: Prisma.JsonValue }): PublishedWorkflow {
    const def = row.document as unknown as WorkflowGraphDef;
    const compiled = compileWorkflow(def);
    if (!compiled.ok) {
      // A stored version failing to compile means data corruption; fail loudly.
      throw new Error(`Stored workflow version ${row.version} no longer compiles.`);
    }
    return { graphId, version: row.version, workflow: compiled.workflow };
  }
}
