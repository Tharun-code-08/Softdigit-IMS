import { Injectable } from '@nestjs/common';
import { ExceptionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ExceptionRule, ExceptionInput, RuleContext } from './exception.rule';

/**
 * One exception per entity *and* scope: the same product can be low at two
 * plants, or have two different integrity issues, and each is its own row.
 */
function dedupeKey(entityType: string, entityId: string, metadata: unknown): string {
  const meta = (metadata ?? {}) as { shopId?: unknown; issue?: unknown };
  const shop = typeof meta.shopId === 'string' ? meta.shopId : '';
  const issue = typeof meta.issue === 'string' ? meta.issue : '';
  return `${entityType}:${entityId}:${shop}:${issue}`;
}

@Injectable()
export class ExceptionEngineService {
  private rules: Map<string, ExceptionRule> = new Map();

  constructor(private readonly prisma: PrismaService) {}

  registerRule(rule: ExceptionRule): void {
    this.rules.set(rule.name, rule);
  }

  async executeAllRules(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
    const context: RuleContext = { tx, companyId };
    const detectedByType = new Map<string, Set<string>>();

    for (const [, rule] of this.rules) {
      try {
        const exceptions = await rule.evaluate(context);
        const detected = new Set<string>();
        const open = exceptions.length ? await this.openByKey(tx, companyId, exceptions) : new Map<string, string>();
        for (const ex of exceptions) {
          await this.createOrUpdate(tx, companyId, ex, open);
          detected.add(dedupeKey(ex.entityType, ex.entityId, ex.metadata));
        }
        detectedByType.set(rule.type, detected);
      } catch (error) {
        console.error(`Failed to execute rule ${rule.name}:`, error);
      }
    }

    // Auto-resolve: any OPEN/ACKNOWLEDGED exception whose rule ran but no
    // longer reports it has cleared itself (stock arrived, lot unblocked, …).
    for (const [type, detected] of detectedByType) {
      const openOnes = await tx.inventoryException.findMany({
        where: {
          companyId,
          type: type as ExceptionType,
          status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        },
        select: { id: true, entityType: true, entityId: true, metadata: true },
      });
      for (const ex of openOnes) {
        if (!detected.has(dedupeKey(ex.entityType, ex.entityId, ex.metadata))) {
          await this.resolve(tx, ex.id, null, 'AUTOMATIC', 'Condition no longer detected');
        }
      }
    }
  }

  /** The open or acknowledged exceptions of the inputs' types, by type and dedupe key. */
  private async openByKey(tx: Prisma.TransactionClient, companyId: string, inputs: ExceptionInput[]): Promise<Map<string, string>> {
    const rows = await tx.inventoryException.findMany({
      where: { companyId, type: { in: [...new Set(inputs.map((input) => input.type))] }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      select: { id: true, type: true, entityType: true, entityId: true, metadata: true },
    });
    const open = new Map<string, string>();
    for (const row of rows) {
      const key = `${row.type}|${dedupeKey(row.entityType, row.entityId, row.metadata)}`;
      if (!open.has(key)) open.set(key, row.id);
    }
    return open;
  }

  /** `open`: what openByKey found, when many are recorded at once; a new exception is added to it. */
  async createOrUpdate(
    tx: Prisma.TransactionClient,
    companyId: string,
    input: ExceptionInput,
    open?: Map<string, string>,
  ): Promise<void> {
    const { type, severity, entityType, entityId, title, description, metadata } = input;

    // Check if OPEN/ACKNOWLEDGED exception already exists for deduplication
    const key = `${type}|${dedupeKey(entityType, entityId, metadata)}`;
    const known = open ?? (await this.openByKey(tx, companyId, [input]));
    const existing = known.get(key);

    if (existing) {
      // Still detected: refresh what may have changed (stock level, severity).
      await tx.inventoryException.update({
        where: { id: existing },
        data: {
          lastDetectedAt: new Date(),
          severity,
          title,
          description,
          ...(metadata ? { metadata } : {}),
        },
      });
    } else {
      // Create new exception
      const created = await tx.inventoryException.create({
        data: {
          companyId,
          type,
          severity,
          entityType,
          entityId,
          title,
          description,
          status: 'OPEN',
          firstDetectedAt: new Date(),
          lastDetectedAt: new Date(),
          metadata: metadata || {},
        },
        select: { id: true },
      });
      known.set(key, created.id);
    }
  }

  async acknowledge(
    tx: Prisma.TransactionClient,
    exceptionId: string,
    userId: string,
  ): Promise<void> {
    await tx.inventoryException.update({
      where: { id: exceptionId },
      data: {
        status: 'ACKNOWLEDGED',
        acknowledgedAt: new Date(),
        acknowledgedBy: userId,
      },
    });
  }

  async resolve(
    tx: Prisma.TransactionClient,
    exceptionId: string,
    userId: string | null,
    resolutionType: 'AUTOMATIC' | 'MANUAL',
    resolutionNotes?: string,
  ): Promise<void> {
    await tx.inventoryException.update({
      where: { id: exceptionId },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolvedBy: userId,
        resolutionType,
        resolutionNotes,
      },
    });
  }

  async getExceptionsByCompany(
    companyId: string,
    filters?: {
      status?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
      severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
      type?: string;
      limit?: number;
    },
  ) {
    return this.prisma.inventoryException.findMany({
      where: {
        companyId,
        ...(filters?.status && { status: filters.status }),
        ...(filters?.severity && { severity: filters.severity }),
        ...(filters?.type && { type: filters.type as ExceptionType }),
      },
      orderBy: {
        lastDetectedAt: 'desc',
      },
      take: filters?.limit || 100,
    });
  }

  async getExceptionCounts(companyId: string) {
    const [critical, high, medium, low, open, acknowledged] = await Promise.all([
      this.prisma.inventoryException.count({
        where: { companyId, severity: 'CRITICAL', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      }),
      this.prisma.inventoryException.count({
        where: { companyId, severity: 'HIGH', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      }),
      this.prisma.inventoryException.count({
        where: { companyId, severity: 'MEDIUM', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      }),
      this.prisma.inventoryException.count({
        where: { companyId, severity: 'LOW', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      }),
      this.prisma.inventoryException.count({
        where: { companyId, status: 'OPEN' },
      }),
      this.prisma.inventoryException.count({
        where: { companyId, status: 'ACKNOWLEDGED' },
      }),
    ]);

    return { critical, high, medium, low, open, acknowledged };
  }
}
