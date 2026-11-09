import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type IntegrationSync } from '@prisma/client';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { assertIntegrationLimit, syncLimit } from '../../common/integrations/integration-limits';
import type { RequestUser } from '../../common/types/request-user';
import { templateIssues } from '../../common/workflow-engine/plugins/payload-template';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { plaintextCredentialFindings, SECRET_NAME } from '../secret-vault/secret-vault.service';

/** What a sync may push today. Each entity names the records the dispatcher reads. */
export const SYNC_ENTITIES = ['invoice'] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const SYNC_INTERVAL_MINUTES = { min: 5, max: 1440 } as const;

export type SyncInput = {
  connection?: string;
  entity?: string;
  path?: string | null;
  body?: Record<string, unknown> | null;
  intervalMinutes?: number;
  enabled?: boolean;
  /** On create: "now" (default) sends only records changed from now on; "all" sends every record first. */
  startFrom?: 'now' | 'all';
};

/** Where the next run starts: "all", "now", or an ISO date/time (changes after it). */
export type SyncResetInput = { from?: string };

const invalid = (code: string, message: string) => new BadRequestException({ code, message });

/**
 * A company's scheduled syncs (E17, #195): every intervalMinutes, each invoice
 * changed since the last run is queued to a connection as a connector webhook,
 * with the sync's body template. The dispatcher (IntegrationSyncDispatcher)
 * does the queuing; this service owns the definitions.
 */
@Injectable()
export class IntegrationSyncsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(row: IntegrationSync & { connection: { name: string } }) {
    const { connection, connectionId: _c, companyId: _co, cursorId: _ci, ...rest } = row;
    return { ...rest, connection: connection.name };
  }

  private async find(name: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationSync.findUnique({ where: { companyId_name: { companyId, name } }, include: { connection: { select: { name: true } } } });
    if (!row) throw new NotFoundException(`No sync named ${name}`);
    return row;
  }

  /** Checks a definition as it will be stored, and resolves its connection. */
  private async validate(companyId: string, input: Required<Pick<SyncInput, 'connection' | 'intervalMinutes'>> & SyncInput) {
    const entity = input.entity ?? 'invoice';
    if (!(SYNC_ENTITIES as readonly string[]).includes(entity)) throw invalid('BAD_SYNC', `entity must be one of ${SYNC_ENTITIES.join(', ')}`);
    const { min, max } = SYNC_INTERVAL_MINUTES;
    if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < min || input.intervalMinutes > max) {
      throw invalid('BAD_SYNC', `intervalMinutes must be a whole number from ${min} to ${max}`);
    }
    if (input.path != null) {
      if (typeof input.path !== 'string' || !input.path.startsWith('/') || input.path.length > 500) throw invalid('BAD_SYNC', 'path must start with "/"');
      const found = plaintextCredentialFindings({ url: `https://connection.invalid${input.path}` });
      if (found.length) throw invalid('PLAINTEXT_CREDENTIAL', `Store credentials in the secret vault and refer to them in the connection's headers: ${found.join(', ')}`);
    }
    if (input.body != null) {
      const issues = templateIssues(input.body);
      if (issues.length) throw new BadRequestException({ code: issues[0].code, message: issues.map((i) => i.message).join('; ') });
    }
    const connection = await this.prisma.integrationConnection.findUnique({ where: { companyId_name: { companyId, name: input.connection } }, select: { id: true, name: true, kind: true } });
    if (!connection) throw invalid('UNKNOWN_CONNECTION', `No connection named ${input.connection}`);
    // A sync queues webhooks, which post to a REST API.
    if (connection.kind !== 'REST') throw invalid('CONNECTION_KIND', `Connection ${connection.name} is a ${connection.kind} connection; a sync needs a REST connection`);
    return { entity, connection: { id: connection.id, name: connection.name } };
  }

  async list() {
    const companyId = requireTenantCompanyId();
    const rows = await this.prisma.integrationSync.findMany({ where: { companyId }, orderBy: { name: 'asc' }, include: { connection: { select: { name: true } } } });
    return rows.map((r) => this.view(r));
  }

  async create(user: RequestUser, name: string, input: SyncInput) {
    const companyId = requireTenantCompanyId();
    if (!SECRET_NAME.test(name)) throw new BadRequestException('Sync names start with a letter and use letters, digits, ".", "_" or "-" (at most 64)');
    if (typeof input.connection !== 'string' || input.intervalMinutes === undefined) throw invalid('BAD_SYNC', 'connection and intervalMinutes are required');
    if (input.startFrom !== undefined && input.startFrom !== 'now' && input.startFrom !== 'all') throw invalid('BAD_SYNC', 'startFrom must be "now" or "all"');
    const { entity, connection } = await this.validate(companyId, { ...input, connection: input.connection, intervalMinutes: input.intervalMinutes });
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await assertIntegrationLimit(tx, 'syncs', companyId, syncLimit(), () => tx.integrationSync.count({ where: { companyId } }));
        return tx.integrationSync.create({
          data: {
            companyId,
            connectionId: connection.id,
            name,
            entity,
            path: input.path ?? null,
            body: input.body ? (input.body as Prisma.InputJsonValue) : Prisma.DbNull,
            intervalMinutes: input.intervalMinutes!,
            enabled: input.enabled ?? true,
            // From now: only changes made after the sync exists, unless asked for every record.
            cursorAt: input.startFrom === 'all' ? null : new Date(),
            createdById: user.id,
            updatedById: user.id,
          },
          include: { connection: { select: { name: true } } },
        });
      });
      await this.audit.logTenant(user, { action: AuditAction.SYNC_CREATED, entityType: 'IntegrationSync', entityId: row.id, newValues: this.auditView(row) });
      return this.view(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A sync named ${name} already exists`);
      throw err;
    }
  }

  async update(user: RequestUser, name: string, input: SyncInput) {
    const before = await this.find(name);
    const { entity, connection } = await this.validate(before.companyId, {
      ...input,
      connection: input.connection ?? before.connection.name,
      intervalMinutes: input.intervalMinutes ?? before.intervalMinutes,
      entity: input.entity ?? before.entity,
    });
    const definitionChanged = ['connection', 'entity', 'path', 'body'].some((k) => input[k as keyof SyncInput] !== undefined);
    const row = await this.prisma.integrationSync.update({
      where: { id: before.id },
      data: {
        connectionId: connection.id,
        entity,
        ...(input.path !== undefined ? { path: input.path } : {}),
        ...(input.body !== undefined ? { body: input.body ? (input.body as Prisma.InputJsonValue) : Prisma.DbNull } : {}),
        ...(input.intervalMinutes !== undefined ? { intervalMinutes: input.intervalMinutes } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(definitionChanged ? { version: { increment: 1 } } : {}),
        updatedById: user.id,
      },
      include: { connection: { select: { name: true } } },
    });
    await this.audit.logTenant(user, { action: AuditAction.SYNC_UPDATED, entityType: 'IntegrationSync', entityId: row.id, oldValues: this.auditView(before), newValues: this.auditView(row) });
    return this.view(row);
  }

  async remove(user: RequestUser, name: string) {
    const row = await this.find(name);
    await this.prisma.integrationSync.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.SYNC_DELETED, entityType: 'IntegrationSync', entityId: row.id, newValues: { name } });
  }

  /** Moves where the next run starts: every record ("all"), changes from now, or changes after a given time. */
  async reset(user: RequestUser, name: string, input: SyncResetInput) {
    const before = await this.find(name);
    const from = input.from ?? 'now';
    let cursorAt: Date | null;
    if (from === 'all') cursorAt = null;
    else if (from === 'now') cursorAt = new Date();
    else {
      cursorAt = new Date(from);
      if (Number.isNaN(cursorAt.getTime())) throw invalid('BAD_SYNC', 'from must be "all", "now" or an ISO date and time');
    }
    const row = await this.prisma.integrationSync.update({
      where: { id: before.id },
      data: { cursorAt, cursorId: null, updatedById: user.id },
      include: { connection: { select: { name: true } } },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.SYNC_UPDATED,
      entityType: 'IntegrationSync',
      entityId: row.id,
      oldValues: { cursorAt: before.cursorAt },
      newValues: { cursorAt: row.cursorAt, change: 'reset' },
    });
    return this.view(row);
  }

  /** Makes the sync due now: the dispatcher queues its changes on its next tick (within a minute). */
  async runNow(user: RequestUser, name: string) {
    const before = await this.find(name);
    if (!before.enabled) throw new ConflictException({ code: 'SYNC_DISABLED', message: 'Enable the sync before running it' });
    const row = await this.prisma.integrationSync.update({ where: { id: before.id }, data: { nextRunAt: new Date(), updatedById: user.id }, include: { connection: { select: { name: true } } } });
    return this.view(row);
  }

  private auditView(row: IntegrationSync & { connection: { name: string } }) {
    return { name: row.name, connection: row.connection.name, entity: row.entity, path: row.path, intervalMinutes: row.intervalMinutes, enabled: row.enabled, version: row.version, hasBody: row.body !== null };
  }
}
