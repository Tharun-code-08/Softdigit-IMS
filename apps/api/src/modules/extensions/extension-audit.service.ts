import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, ExtensionOperation, ExtensionOperationOutcome, ExtensionStatus, Prisma } from '@prisma/client';
import { RequestContextStore } from '../../common/context/request-context';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { Db } from './extension-context.service';

export type ExtensionAuditInput = {
  tenantExtensionId?: string | null;
  extensionId: string;
  extensionVersion?: string | null;
  operation: ExtensionOperation;
  outcome: ExtensionOperationOutcome;
  previousStatus?: ExtensionStatus | null;
  newStatus?: ExtensionStatus | null;
  actorId: string;
  referenceVersion?: string | null;
  validation?: unknown;
  compatibility?: unknown;
  detail?: unknown;
};

const AUDIT_ACTION: Record<ExtensionOperation, AuditAction> = {
  INSTALL: AuditAction.CREATE,
  ENABLE: AuditAction.UPDATE,
  DISABLE: AuditAction.UPDATE,
  UPGRADE: AuditAction.UPDATE,
  ROLLBACK: AuditAction.UPDATE,
  UNINSTALL: AuditAction.DELETE,
};

const json = (value: unknown): Prisma.InputJsonValue | undefined =>
  value === undefined || value === null ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);

/**
 * The extension lifecycle trail (#196). Successful operations are recorded inside
 * the operation's transaction, so the change and its record commit together;
 * rejected attempts are recorded on their own after the rollback. Each event is
 * also mirrored to the tenant audit log, where the rest of the company's history is.
 */
@Injectable()
export class ExtensionAuditService {
  private readonly logger = new Logger(ExtensionAuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async record(event: ExtensionAuditInput, db: Db = this.prisma) {
    const companyId = requireTenantCompanyId();
    return db.extensionAuditEvent.create({
      data: {
        companyId,
        tenantExtensionId: event.tenantExtensionId ?? null,
        extensionId: event.extensionId,
        extensionVersion: event.extensionVersion ?? null,
        operation: event.operation,
        outcome: event.outcome,
        previousStatus: event.previousStatus ?? null,
        newStatus: event.newStatus ?? null,
        actorId: event.actorId,
        referenceVersion: event.referenceVersion ?? null,
        validation: json(event.validation),
        compatibility: json(event.compatibility),
        detail: json(event.detail),
        requestId: RequestContextStore.getRequestId() ?? null,
      },
    });
  }

  /** A refused operation. Never throws: the caller is already reporting the refusal. */
  async recordRejection(event: Omit<ExtensionAuditInput, 'outcome'>) {
    try {
      await this.record({ ...event, outcome: ExtensionOperationOutcome.REJECTED });
    } catch (err) {
      this.logger.warn(`Could not record rejected ${event.operation} of ${event.extensionId}: ${(err as Error).message}`);
    }
    await this.mirror({ ...event, outcome: ExtensionOperationOutcome.REJECTED });
  }

  /** Copies an event to the tenant audit log (non-blocking, like every AuditService write). */
  async mirror(event: ExtensionAuditInput) {
    await this.audit.log({
      companyId: requireTenantCompanyId(),
      userId: event.actorId,
      action: AUDIT_ACTION[event.operation],
      entityType: 'TenantExtension',
      entityId: event.tenantExtensionId ?? undefined,
      oldValues: json({ status: event.previousStatus ?? null }),
      newValues: json({ status: event.newStatus ?? null, version: event.extensionVersion ?? null }),
      reason: `extension.${event.operation.toLowerCase()}.${event.outcome.toLowerCase()}`,
      metadata: json({ extensionId: event.extensionId, referenceVersion: event.referenceVersion ?? null }),
    });
  }

  list(args: { extensionId?: string; take: number; cursor?: string }) {
    return this.prisma.extensionAuditEvent.findMany({
      where: { companyId: requireTenantCompanyId(), ...(args.extensionId ? { extensionId: args.extensionId } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
    });
  }
}
