import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  CreateApprovalRequestDto,
  ApproveApprovalDto,
  RejectApprovalDto,
  ApprovalFilterDto,
  ApprovalRequestResponseDto,
  ReassignApprovalDto,
  type ApprovalBox,
} from '../dto';
import {
  ApprovalRequest,
  ApprovalStatus,
  ApprovalComment,
  ApprovalType,
} from '@prisma/client';
import { NotificationService } from '../../notifications/services';
import { AlertType, NotificationPriority, NotificationModule } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { ApprovalHandlerRegistry } from './approval-handler.registry';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { Optional } from '@nestjs/common';
import {
  buildApproveAudit,
  buildRejectAudit,
  buildEscalateAudit,
  buildReassignAudit,
} from '../../../common/state-machines/approval-audit';
import { memberOf } from '../../../common/auth/company-members';
import { keyReused } from '../../../common/utils/idempotency';
import { holdSave, rememberSave, saveSlot } from '../../../common/utils/saves';

/** Public-safe user fields for embedding in approval responses (never the full row). */
const USER_SUMMARY_SELECT = { id: true, name: true, email: true } satisfies Prisma.UserSelect;
/** Who asked, by name (mobile P14 shows it on the approval). */
const REQUESTER_SELECT = { id: true, name: true } satisfies Prisma.UserSelect;

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly audit: AuditService,
    private readonly handlers: ApprovalHandlerRegistry,
    /** S17: approval events (the notification engine tells the approver or requester). Absent in hand-built unit tests. */
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /**
   * S17: tells the approver a request awaits them. Emitted in the caller's transaction (the approval.requested event),
   * so the notification goes out exactly when the request commits, once, through the notification engine (and to any
   * webhook subscribed to it). Every place that creates a request calls this.
   */
  async notifyRequested(tx: Prisma.TransactionClient, approval: ApprovalEventRow): Promise<void> {
    if (!this.outbox) return;
    await this.outbox.emit(tx, {
      eventType: 'approval.requested',
      eventVersion: 1,
      aggregateType: 'ApprovalRequest',
      aggregateId: approval.id,
      companyId: approval.companyId,
      actorId: approval.requestedBy,
      payload: {
        approvalId: approval.id,
        approvalType: approval.approvalType,
        assignedToUserId: approval.assignedTo,
        ...(approval.documentNumber ? { documentNumber: approval.documentNumber } : {}),
        ...(approval.description ? { description: approval.description } : {}),
      },
    });
  }

  /** S17: tells the requester their request was approved or rejected (approval.approved / approval.rejected), in the deciding transaction. */
  async notifyDecided(tx: Prisma.TransactionClient, approval: ApprovalEventRow, decision: 'APPROVED' | 'REJECTED', opts: { deciderId: string; reason?: string | null }): Promise<void> {
    if (!this.outbox) return;
    await this.outbox.emit(tx, {
      eventType: decision === 'APPROVED' ? 'approval.approved' : 'approval.rejected',
      eventVersion: 1,
      aggregateType: 'ApprovalRequest',
      aggregateId: approval.id,
      companyId: approval.companyId,
      actorId: opts.deciderId,
      payload: {
        approvalId: approval.id,
        approvalType: approval.approvalType,
        requestedByUserId: approval.requestedBy,
        ...(approval.documentNumber ? { documentNumber: approval.documentNumber } : {}),
        ...(decision === 'REJECTED' && opts.reason ? { rejectionReason: opts.reason } : {}),
      },
    });
  }

  /**
   * Convert Decimal to number for API responses
   */
  private formatApprovalResponse(approval: any): any {
    return {
      ...approval,
      amount: approval.amount ? Number(approval.amount) : null,
    } as ApprovalRequestResponseDto;
  }

  /**
   * Create an approval request
   */
  async createApprovalRequest(
    dto: CreateApprovalRequestDto,
    requestedBy: string,
    companyId: string,
  ): Promise<ApprovalRequestResponseDto> {
    // Document types with a decision handler (journal and payment entries, stocktakes) are
    // asked for by submitting the document, which links it to its request. A request made
    // here would point at a document without being its request, and deciding it would act on it.
    if (this.handlers.get(dto.approvalType)) {
      throw new BadRequestException(`A ${dto.approvalType} approval is requested by submitting the document itself`);
    }

    // A requester cannot approve their own document.
    if (dto.assignedTo === requestedBy) {
      throw new BadRequestException('You cannot assign an approval to yourself');
    }

    // Validate assignee exists and belongs to the requester's organisation.
    const assignee = await this.findCompanyUser(dto.assignedTo, companyId);

    if (!assignee) {
      throw new NotFoundException('Approver user not found');
    }

    // Create the request and tell the approver (S17: the approval.requested event, in the same transaction).
    const approval = await this.prisma.$transaction(async (tx) => {
      const created = await tx.approvalRequest.create({
        data: {
          companyId,
          requestedBy,
          assignedTo: dto.assignedTo,
          approvalType: dto.approvalType,
          referenceId: dto.referenceId,
          documentNumber: dto.documentNumber,
          amount: dto.amount,
          description: dto.description,
          requiredAt: dto.requiredAt ? new Date(dto.requiredAt) : undefined,
          status: ApprovalStatus.PENDING,
        },
      });
      await this.notifyRequested(tx, created);
      return created;
    });

    return this.formatApprovalResponse(approval);
  }

  /**
   * The requests in one box: waiting on the person, sent by them, or every one they may see (a shop-scoped person,
   * participantId, sees only the ones they take part in). Search and filters cover every page.
   */
  async getApprovals(
    userId: string,
    companyId: string,
    filter: ApprovalFilterDto,
    participantId?: string,
  ): Promise<{ data: ApprovalRequest[]; total: number; pendingCount: number }> {
    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ApprovalRequestWhereInput = { companyId, ...boxWhere(filter.box ?? 'mine', userId, participantId) };
    const search = filter.search?.trim();
    if (search) {
      where.AND = [{ OR: [{ documentNumber: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] }];
    }
    if (filter.requiredFrom) {
      where.requiredAt = { gte: new Date(filter.requiredFrom) };
    }

    if (filter.status) {
      where.status = filter.status;
    }

    if (filter.approvalType) {
      where.approvalType = filter.approvalType;
    }

    const sortOrder = filter.sortOrder === 'asc' ? 'asc' : 'desc';

    const [data, total, pendingCount] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        orderBy: { [filter.sortBy || 'createdAt']: sortOrder },
        skip,
        take: limit,
        include: { comments: true, requester: { select: REQUESTER_SELECT }, approver: { select: REQUESTER_SELECT } },
      }),
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.count({
        where: { ...where, status: ApprovalStatus.PENDING },
      }),
    ]);

    return { data, total, pendingCount };
  }

  /**
   * Get a single approval request
   */
  async getApproval(approvalId: string, companyId: string, participantId?: string): Promise<ApprovalRequestResponseDto> {
    const approval = await this.prisma.approvalRequest.findFirst({
      // B6.1a-3: participantId (a shop-scoped person) sees only approvals they requested or must decide.
      where: { id: approvalId, companyId, ...participantWhere(participantId) },
      include: {
        comments: {
          include: { user: { select: USER_SUMMARY_SELECT } },
        },
        escalations: true,
        requester: { select: REQUESTER_SELECT },
        approver: { select: REQUESTER_SELECT },
      },
    });

    if (!approval) {
      throw new NotFoundException('Approval request not found');
    }

    return this.formatApprovalResponse(approval);
  }

  /**
   * Approve an approval request
   */
  async approve(
    approvalId: string,
    approverId: string,
    companyId: string,
    dto: ApproveApprovalDto,
    options: { fromPhoneApp?: boolean } = {},
  ): Promise<ApprovalRequestResponseDto> {
    const approval = await this.getApproval(approvalId, companyId);

    if (approval.assignedTo !== approverId) {
      throw new BadRequestException('Not authorized to approve this request');
    }

    if (approval.status !== ApprovalStatus.PENDING) {
      throw new BadRequestException(`Cannot approve: already ${approval.status}`);
    }

    // Update approval status and write the audit row in one transaction so
    // the state change and its audit trail commit or roll back together.
    const handler = this.handlers.get(approval.approvalType as ApprovalType);
    const decide = async (tx: Prisma.TransactionClient) => {
      // Decide only a request that is still PENDING. A concurrent decision waits
      // on this row and then finds it decided, so it fails instead of running the
      // document's handler a second time.
      await this.claimPending(tx, approvalId, { status: ApprovalStatus.APPROVED, approvedAt: new Date() });
      await handler?.onApproved?.(tx, {
        request: approval,
        approverId,
        companyId,
        lineReasons: dto.lineReasons,
        fromPhoneApp: options.fromPhoneApp,
      });
      const result = await tx.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } });
      await this.notifyDecided(tx, result, 'APPROVED', { deciderId: approverId });

      await this.audit.log(
        buildApproveAudit({
          companyId,
          userId: approverId,
          approvalId,
          approvalType: approval.approvalType,
          documentNumber: approval.documentNumber,
          comment: dto.comment,
        }),
        tx,
      );

      return result;
    };
    const updated = await this.prisma.$transaction(decide, handler?.timeoutMs ? { timeout: handler.timeoutMs } : undefined);

    // Add comment if provided
    if (dto.comment) {
      await this.addComment(approvalId, approverId, companyId, dto.comment);
    }

    return this.formatApprovalResponse(updated);
  }

  /**
   * Reject an approval request
   */
  async reject(
    approvalId: string,
    approverId: string,
    companyId: string,
    dto: RejectApprovalDto,
  ): Promise<ApprovalRequestResponseDto> {
    const approval = await this.getApproval(approvalId, companyId);

    if (approval.assignedTo !== approverId) {
      throw new BadRequestException('Not authorized to reject this request');
    }

    if (approval.status !== ApprovalStatus.PENDING) {
      throw new BadRequestException(`Cannot reject: already ${approval.status}`);
    }

    // Update approval status and write the audit row in one transaction.
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.claimPending(tx, approvalId, {
        status: ApprovalStatus.REJECTED,
        rejectionReason: dto.rejectionReason,
        rejectedAt: new Date(),
      });
      await this.handlers.get(approval.approvalType as ApprovalType)?.onRejected?.(tx, {
        request: approval,
        approverId,
        companyId,
        reason: dto.rejectionReason,
      });
      const result = await tx.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } });
      await this.notifyDecided(tx, result, 'REJECTED', { deciderId: approverId, reason: dto.rejectionReason });

      await this.audit.log(
        buildRejectAudit({
          companyId,
          userId: approverId,
          approvalId,
          approvalType: approval.approvalType,
          documentNumber: approval.documentNumber,
          reason: dto.rejectionReason,
          comment: dto.comment,
        }),
        tx,
      );

      return result;
    });

    // Add comment if provided
    if (dto.comment) {
      await this.addComment(approvalId, approverId, companyId, dto.comment);
    }

    return this.formatApprovalResponse(updated);
  }

  /**
   * Add comment to approval
   */
  async addComment(
    approvalId: string,
    userId: string,
    companyId: string,
    comment: string,
    participantId?: string,
    /** A send again with this key gives back the comment the first one made. */
    idempotencyKey?: string,
  ): Promise<ApprovalComment> {
    await this.getApproval(approvalId, companyId, participantId);

    const data = { approvalId, userId, comment };
    const slot = saveSlot('approval-comment', { id: userId, companyId }, idempotencyKey);
    if (!slot) return this.prisma.approvalComment.create({ data });
    return this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) {
        const made = await tx.approvalComment.findUniqueOrThrow({ where: { id: held } });
        if (made.approvalId !== approvalId) throw keyReused('Idempotency key was already used for a comment on another request');
        return made;
      }
      const created = await tx.approvalComment.create({ data });
      await rememberSave(tx, slot, created.id);
      return created;
    });
  }

  /**
   * Get comments for an approval
   */
  async getComments(approvalId: string, companyId: string, participantId?: string): Promise<ApprovalComment[]> {
    await this.getApproval(approvalId, companyId, participantId);
    return this.prisma.approvalComment.findMany({
      where: { approvalId },
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Who this pending request could be given to. */
  async assignees(approvalId: string, companyId: string): Promise<{ id: string; name: string }[]> {
    const approval = await this.getApproval(approvalId, companyId);
    if (approval.status !== ApprovalStatus.PENDING) return [];
    const people = await this.prisma.user.findMany({
      where: { ...memberOf(companyId), isActive: true, deletedAt: null, id: { notIn: [approval.requestedBy, approval.assignedTo] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 200,
    });
    const handler = this.handlers.get(approval.approvalType as ApprovalType);
    if (!handler?.assigneeProblem) return people;
    const allowed: { id: string; name: string }[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const person of people) {
        if (!(await handler.assigneeProblem!(tx, { request: approval, companyId, assigneeId: person.id }))) allowed.push(person);
      }
    }, { timeout: 30_000 });
    return allowed;
  }

  /** Gives a pending request to another approver. The approver, the requester or an Owner/Admin may. */
  async reassign(
    approvalId: string,
    companyId: string,
    dto: ReassignApprovalDto,
    actor: { id: string; role: string },
  ): Promise<ApprovalRequestResponseDto> {
    const approval = await this.getApproval(approvalId, companyId);
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN' && actor.id !== approval.requestedBy && actor.id !== approval.assignedTo) {
      throw new ForbiddenException('You cannot reassign this approval');
    }
    if (approval.status !== ApprovalStatus.PENDING) throw new BadRequestException('Only pending approvals can be reassigned');
    if (dto.assignedTo === approval.requestedBy) throw new BadRequestException('The requester cannot approve their own request');
    if (dto.assignedTo === approval.assignedTo) throw new BadRequestException('This person already has the request');
    const person = await this.prisma.user.findFirst({ where: { id: dto.assignedTo, ...memberOf(companyId), isActive: true, deletedAt: null }, select: { id: true, name: true } });
    if (!person) throw new NotFoundException('Approver user not found');
    const handler = this.handlers.get(approval.approvalType as ApprovalType);
    const context = { request: approval, companyId, assigneeId: person.id };

    const updated = await this.prisma.$transaction(async (tx) => {
      const problem = await handler?.assigneeProblem?.(tx, context);
      if (problem) throw new BadRequestException(problem);
      const moved = await tx.approvalRequest.updateMany({
        where: { id: approvalId, status: ApprovalStatus.PENDING, assignedTo: approval.assignedTo },
        data: { assignedTo: person.id },
      });
      if (moved.count !== 1) throw new ConflictException('This approval request changed meanwhile; reload it');
      await handler?.onReassigned?.(tx, context);
      await tx.approvalComment.create({
        data: { approvalId, userId: actor.id, comment: `Reassigned to ${person.name}${dto.reason?.trim() ? `: ${dto.reason.trim()}` : ''}` },
      });
      const result = await tx.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } });
      await this.notifyRequested(tx, result);
      await this.audit.log(
        buildReassignAudit({ companyId, userId: actor.id, approvalId, approvalType: approval.approvalType, documentNumber: approval.documentNumber, from: approval.assignedTo, to: person.id, reason: dto.reason }),
        tx,
      );
      return result;
    });
    return this.formatApprovalResponse(updated);
  }

  /**
   * Check if approval requires escalation
   */
  async checkEscalation(
    approvalId: string,
    companyId: string,
    actorId?: string,
    actorRole?: string,
  ): Promise<void> {
    const approval = await this.getApproval(approvalId, companyId);

    if (approval.status !== ApprovalStatus.PENDING) {
      return;
    }

    // Check if approval is overdue
    const now = new Date();
    const requireDate = approval.requiredAt;

    if (requireDate && now > requireDate) {
      // Escalate to higher authority
      await this.escalateApproval(approvalId, companyId, undefined, actorId, actorRole);
    }
  }

  /**
   * Escalate approval to a higher authority
   */
  async escalateApproval(
    approvalId: string,
    companyId: string,
    escalatedTo?: string,
    actorId?: string,
    actorRole?: string,
  ): Promise<void> {
    const approval = await this.getApproval(approvalId, companyId);
    // Only the requester, the current assignee or an Owner/Admin may escalate.
    if (
      actorRole !== undefined &&
      actorRole !== 'OWNER' &&
      actorRole !== 'ADMIN' &&
      actorId !== approval.requestedBy &&
      actorId !== approval.assignedTo
    ) {
      throw new ForbiddenException('You cannot escalate this approval');
    }
    if (approval.status !== ApprovalStatus.PENDING) {
      throw new BadRequestException('Only pending approvals can be escalated');
    }
    if (escalatedTo) {
      if (escalatedTo === approval.requestedBy) {
        throw new BadRequestException('Cannot escalate an approval to its requester');
      }
      const target = await this.findCompanyUser(escalatedTo, companyId);
      if (!target) {
        throw new NotFoundException('Escalation target user not found');
      }
    }

    // Count existing escalations for this approval
    const escalationCount = await this.prisma.approvalEscalation.count({
      where: { approvalId },
    });

    // Get escalation targets from configuration
    // For now, we'll just record the escalation
    if (escalatedTo) {
      const level = escalationCount + 1;
      const reason = 'Approval overdue';

      // Record the escalation and its audit row atomically.
      await this.prisma.$transaction(async (tx) => {
        await tx.approvalEscalation.create({
          data: {
            approvalId,
            escalatedTo,
            level,
            reason,
          },
        });

        await this.audit.log(
          buildEscalateAudit({
            companyId: approval.companyId,
            userId: actorId,
            approvalId,
            approvalType: approval.approvalType,
            documentNumber: approval.documentNumber,
            level,
            escalatedTo,
            reason,
          }),
          tx,
        );
      });

      // Send notification to escalated user
      try {
        // Through NotificationService so it is also pushed (mobile A12). An approval module
        // "created" type: it is waiting on the person (it was "approved", which read wrongly).
        await this.notificationService.create(
          {
            userId: escalatedTo,
            title: `Escalated Approval: ${approval.documentNumber || approval.approvalType}`,
            message: `An approval has been escalated to you due to overdue status`,
            type: AlertType.PURCHASE_ORDER_CREATED,
            priority: NotificationPriority.CRITICAL,
            module: NotificationModule.APPROVAL,
            referenceType: approval.approvalType,
            referenceId: approval.id,
            deepLink: `/approvals/${approval.id}`,
          },
          null,
          approval.companyId,
        );
      } catch (error) {
        this.logger.error(`Failed to send escalation notification`, error);
      }
    }
  }

  /**
   * Get pending approvals for reporting/dashboard
   */
  /**
   * Move a PENDING request to its decision. Throws Conflict when it is no
   * longer PENDING (decided concurrently), which rolls back the transaction.
   */
  private async claimPending(
    tx: Prisma.TransactionClient,
    approvalId: string,
    data: Prisma.ApprovalRequestUpdateManyMutationInput,
  ): Promise<void> {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id: approvalId, status: ApprovalStatus.PENDING },
      data,
    });
    if (claimed.count !== 1) {
      throw new ConflictException('This approval request was already decided');
    }
  }

  /** How many requests wait on this person: the number on the Approvals button. */
  async getPendingApprovalsCount(companyId: string, userId: string): Promise<number> {
    return this.prisma.approvalRequest.count({
      where: { companyId, status: ApprovalStatus.PENDING, assignedTo: userId },
    });
  }

  /**
   * Get approval stats for a company
   */
  async getApprovalStats(
    companyId: string,
    userId: string,
    box: ApprovalBox = 'mine',
    participantId?: string,
  ): Promise<{ pending: number; approved: number; rejected: number }> {
    const mine = boxWhere(box, userId, participantId);
    const [pending, approved, rejected] = await Promise.all([
      this.prisma.approvalRequest.count({
        where: { companyId, status: ApprovalStatus.PENDING, ...mine },
      }),
      this.prisma.approvalRequest.count({
        where: { companyId, status: ApprovalStatus.APPROVED, ...mine },
      }),
      this.prisma.approvalRequest.count({
        where: { companyId, status: ApprovalStatus.REJECTED, ...mine },
      }),
    ]);

    return { pending, approved, rejected };
  }

  /** Look up a user only if they belong to the given organisation. */
  private findCompanyUser(userId: string, companyId: string) {
    return this.prisma.user.findFirst({
      where: { id: userId, ...memberOf(companyId) },
      select: { id: true },
    });
  }

  /**
   * Helper to determine notification type based on approval type
   */
  private getNotificationTypeForApproval(approvalType: string): AlertType {
    const typeMap: Record<string, AlertType> = {
      GOODS_RECEIPT: AlertType.GOODS_RECEIPT_APPROVED,
      PURCHASE_ORDER: AlertType.PURCHASE_ORDER_APPROVED,
      RFQ: AlertType.RFQ_APPROVED,
      SALES_QUOTATION: AlertType.SALES_QUOTATION_APPROVED,
      WAREHOUSE_TRANSFER: AlertType.WAREHOUSE_TRANSFER_COMPLETED,
      INVENTORY_ADJUSTMENT: AlertType.INVENTORY_ADJUSTMENT_COMPLETED,
    };

    return typeMap[approvalType] || AlertType.PURCHASE_ORDER_APPROVED;
  }
}

/** What an approval event needs from a request row. */
export type ApprovalEventRow = { id: string; companyId: string; requestedBy: string; assignedTo: string; approvalType: string; documentNumber?: string | null; description?: string | null };

/** B6.1a-3: the approvals a person takes part in (requested or assigned), or every one when undefined. */
export function participantWhere(participantId?: string): { OR?: { requestedBy?: string; assignedTo?: string }[] } {
  return participantId ? { OR: [{ requestedBy: participantId }, { assignedTo: participantId }] } : {};
}

/** The requests a box holds. */
function boxWhere(box: ApprovalBox, userId: string, participantId?: string) {
  if (box === 'mine') return { assignedTo: userId };
  if (box === 'sent') return { requestedBy: userId };
  return participantWhere(participantId);
}
