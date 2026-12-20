import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { AuditAction, ChatMessageStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';

export type ReconcileOutcome = 'delivered' | 'accepted' | 'not_delivered';

export type ReconcileInput = {
  messageId: string;
  outcome: ReconcileOutcome;
  reason: string;
  evidence: string;
  confirm: boolean;
};

/** The send job name each stored message type needs when it is re-queued. */
function resendJobFor(type: string): string {
  switch (type) {
    case 'interactive':
      return 'send-interactive';
    case 'interactive-list':
      return 'send-list';
    case 'flow':
      return 'send-flow';
    case 'document':
      return 'send-document';
    default:
      return 'send-text';
  }
}

/**
 * Evidence-based reconciliation of a DELIVERY_UNKNOWN WhatsApp send (PR9.2 port).
 *
 * The operator declares the outcome after consulting Meta, backed by three
 * guards: explicit `confirm: true`, a recorded reason AND recorded evidence
 * (what was checked — an attestation alone is not proof). The state change is
 * a conditional update from DELIVERY_UNKNOWN only, so concurrent or repeated
 * reconcile/resend requests can never double-fire, and the decision is
 * audit-logged (AuditLog.action = RECONCILE_DELIVERY) with both the reason
 * and the evidence preserved.
 *
 * 'delivered' and 'accepted' both resolve to SENT (Meta holds the message;
 * delivery-status callbacks refine from there, and the operator's call stays
 * in the audit trail). 'not_delivered' is the confirmed non-transmission:
 * the row returns to QUEUED and a fresh send job carries the message id as
 * its stable BullMQ job id — a repeated identical request cannot enqueue a
 * second send. DELIVERY_UNKNOWN is never turned into an automatic retry.
 */
@Injectable()
export class DeliveryReconcileService {
  private readonly logger = new Logger(DeliveryReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('whatsapp') private readonly whatsappQueue: Queue<{ messageId: string }>,
  ) {}

  async reconcile(companyId: string, operatorId: string, input: ReconcileInput): Promise<{ status: string }> {
    if (input.confirm !== true) {
      throw new Error('Reconciliation requires explicit confirmation (confirm: true)');
    }
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 8) {
      throw new Error('A reconciliation reason (min 8 characters) is required for audit');
    }
    const evidence = input.evidence?.trim() ?? '';
    if (evidence.length < 8) {
      throw new Error(
        'Evidence of non-delivery (min 8 characters, e.g. "Meta console: not in the delivery log for 9198…") is required',
      );
    }
    const message = await this.prisma.message.findUnique({
      where: { id: input.messageId },
      include: { conversation: { select: { companyId: true } } },
    });
    if (!message || message.conversation.companyId !== companyId) {
      throw new Error(`Message ${input.messageId} not found for this company`);
    }

    const { count } = await this.prisma.message.updateMany({
      where: { id: input.messageId, status: ChatMessageStatus.DELIVERY_UNKNOWN },
      data: {
        ...(input.outcome === 'not_delivered'
          ? { status: ChatMessageStatus.QUEUED }
          : { status: ChatMessageStatus.SENT }),
        error: `Reconciled as ${input.outcome} — ${reason} (by ${operatorId})`,
      },
    });
    if (count === 0) {
      throw new Error(`Message ${input.messageId} is not in DELIVERY_UNKNOWN state (already reconciled?)`);
    }

    try {
      await this.prisma.auditLog.create({
        data: {
          companyId,
          userId: operatorId,
          action: 'RECONCILE_DELIVERY' as AuditAction,
          entityType: 'message',
          entityId: input.messageId,
          reason,
          newValues: {
            outcome: input.outcome,
            status: input.outcome === 'not_delivered' ? 'QUEUED' : 'SENT',
            evidence,
          },
        },
      });
    } catch (err) {
      // The state change succeeded and is itself authoritative; an audit
      // write failure is surfaced loudly but does not roll the decision back.
      this.logger.error(`Audit write failed for reconcile ${input.messageId}: ${(err as Error).message}`);
    }

    if (input.outcome === 'not_delivered') {
      // Stable job id: repeating this exact reconcile request cannot enqueue
      // a second send (BullMQ de-duplicates on the id).
      await this.whatsappQueue.add(resendJobFor(message.type), { messageId: input.messageId }, { jobId: input.messageId });
    }
    return { status: input.outcome === 'not_delivered' ? 'QUEUED' : 'SENT' };
  }
}
