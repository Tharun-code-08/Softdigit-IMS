import { Injectable } from '@nestjs/common';
import type { ApprovalType, Prisma } from '@prisma/client';

/** The fields of the decided request a handler may use (as it was before the decision). */
export type ApprovalDecisionRequest = {
  id: string;
  approvalType: ApprovalType | string;
  referenceId?: string | null;
  requestedBy?: string | null;
  documentNumber?: string | null;
};

export type ApprovalDecisionContext = {
  request: ApprovalDecisionRequest;
  approverId: string;
  companyId: string;
  /** A stock count's reason per differing line, sent with the approval. */
  lineReasons?: unknown;
  /** Sent by the installed phone app. */
  fromPhoneApp?: boolean;
};

/**
 * What a document type does when its approval request is decided. Handlers
 * run inside the decision's transaction, after the request has been moved off
 * PENDING, so throwing (e.g. on self-approval) rolls back the whole decision,
 * and a request is decided, and its handler run, exactly once.
 */
export interface ApprovalDecisionHandler {
  readonly approvalType: ApprovalType;
  /** How long deciding may take, when longer than usual. */
  readonly timeoutMs?: number;
  onApproved?(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void>;
  onRejected?(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void>;
  /** Why this person cannot be given the request, or null. */
  assigneeProblem?(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<string | null>;
  /** Records the new approver on the document. */
  onReassigned?(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<void>;
}

export type ApprovalReassignContext = { request: ApprovalDecisionRequest; companyId: string; assigneeId: string };

/**
 * Document modules register their decision handler here (in onModuleInit), so
 * the approvals inbox can drive any document type without knowing about it.
 * A type with no handler is decided on the request alone, as before.
 */
@Injectable()
export class ApprovalHandlerRegistry {
  private readonly handlers = new Map<ApprovalType, ApprovalDecisionHandler>();

  register(handler: ApprovalDecisionHandler): void {
    const existing = this.handlers.get(handler.approvalType);
    if (existing && existing !== handler) {
      throw new Error(`An approval handler for ${handler.approvalType} is already registered`);
    }
    this.handlers.set(handler.approvalType, handler);
  }

  get(approvalType: ApprovalType): ApprovalDecisionHandler | undefined {
    return this.handlers.get(approvalType);
  }
}
