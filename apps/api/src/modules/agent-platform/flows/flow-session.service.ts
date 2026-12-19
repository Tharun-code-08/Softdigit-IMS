import { createHash, randomBytes } from 'crypto';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, WhatsAppFlowSessionStatus, type UserChannelLink, type WhatsAppFlowSession } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { TenantContext } from '../../../common/tenant/tenant-context';

/** How long a form can be answered after it was sent. */
export const FLOW_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
/** How long answered, expired and cancelled sessions are kept (for support) before they are deleted. */
const PURGE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const EXPIRE_SWEEP_MS = 10 * 60_000;
const PURGE_SWEEP_MS = 24 * 60 * 60_000;
/** A token is 24 random bytes in base64url (32 characters); anything much longer is not ours. */
const MAX_TOKEN_LENGTH = 200;

/** Why an answer was not taken. `other_number`: it came from a number the form was not sent to (and the form stays open). */
export type SessionProblem = 'unknown' | 'used' | 'expired' | 'cancelled' | 'other_number';

export type ConsumeResult = { ok: true; session: WhatsAppFlowSession } | { ok: false; reason: SessionProblem };

/**
 * The only proof of who is answering a WhatsApp form. The form's token is random, travels only to Meta and the person's
 * phone, and is kept here only as a hash. A form is answered once (an atomic update, so a repeated delivery of the same
 * answer is ignored), only by the number it was sent to, and only before it expires. Sending a new form of the same kind to
 * the same person cancels their earlier one, so only the newest can be answered.
 */
@Injectable()
export class FlowSessionService {
  constructor(private readonly prisma: PrismaService) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  static newToken(): string {
    return randomBytes(24).toString('base64url');
  }

  /** A new form for this person; the earlier open ones of the same kind are cancelled. The token is returned once, here. */
  async open(input: { link: UserChannelLink; conversationId: string; flowKey: string; context?: Prisma.InputJsonValue; now?: Date }): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const now = input.now ?? new Date();
    const token = FlowSessionService.newToken();
    const expiresAt = new Date(now.getTime() + FLOW_SESSION_TTL_MS);
    const [, created] = await this.prisma.$transaction([
      this.prisma.whatsAppFlowSession.updateMany({
        where: { userChannelLinkId: input.link.id, flowKey: input.flowKey, status: WhatsAppFlowSessionStatus.OPEN },
        data: { status: WhatsAppFlowSessionStatus.CANCELLED },
      }),
      this.prisma.whatsAppFlowSession.create({
        data: {
          companyId: input.link.companyId,
          userId: input.link.userId,
          userChannelLinkId: input.link.id,
          conversationId: input.conversationId,
          flowKey: input.flowKey,
          tokenHash: FlowSessionService.hashToken(token),
          expiresAt,
          ...(input.context !== undefined ? { context: input.context } : {}),
        },
        select: { id: true },
      }),
    ]);
    return { token, sessionId: created.id, expiresAt };
  }

  /**
   * Takes the answer to a form: the session is found by the token, must be open, unexpired and meant for this number, and is
   * marked answered in the same step that checks it (so two deliveries cannot both succeed).
   */
  async consume(token: unknown, fromPhone: string, now: Date = new Date()): Promise<ConsumeResult> {
    if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'unknown' };
    const session = await this.prisma.whatsAppFlowSession.findUnique({ where: { tokenHash: FlowSessionService.hashToken(token) }, include: { userChannelLink: { select: { phoneNumber: true } } } });
    if (!session) return { ok: false, reason: 'unknown' };
    // A form answered from another number is not taken, and is not used up: its owner can still answer it.
    if (session.userChannelLink.phoneNumber !== fromPhone) return { ok: false, reason: 'other_number' };
    if (session.status === WhatsAppFlowSessionStatus.SUBMITTED) return { ok: false, reason: 'used' };
    if (session.status === WhatsAppFlowSessionStatus.CANCELLED) return { ok: false, reason: 'cancelled' };
    if (session.status === WhatsAppFlowSessionStatus.EXPIRED || session.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };

    const taken = await this.prisma.whatsAppFlowSession.updateMany({
      where: { id: session.id, status: WhatsAppFlowSessionStatus.OPEN, expiresAt: { gt: now } },
      data: { status: WhatsAppFlowSessionStatus.SUBMITTED, submittedAt: now },
    });
    // Zero rows: another delivery of the same answer got there first.
    if (taken.count === 0) return { ok: false, reason: 'used' };
    const { userChannelLink: _link, ...row } = session;
    return { ok: true, session: { ...row, status: WhatsAppFlowSessionStatus.SUBMITTED, submittedAt: now } };
  }

  /**
   * A form that is still being filled in, found by its token without using it up: the live endpoint serves each screen of a
   * multi-screen form from this. The session must be open and unexpired. The endpoint's requests carry no phone number (Meta
   * signs them and the token is secret), so unlike `consume` this does not check one; the form is answered, and used up, only
   * through `consume`.
   */
  async peek(token: unknown, now: Date = new Date()): Promise<ConsumeResult> {
    if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'unknown' };
    const session = await this.prisma.whatsAppFlowSession.findUnique({ where: { tokenHash: FlowSessionService.hashToken(token) } });
    if (!session) return { ok: false, reason: 'unknown' };
    if (session.status === WhatsAppFlowSessionStatus.SUBMITTED) return { ok: false, reason: 'used' };
    if (session.status === WhatsAppFlowSessionStatus.CANCELLED) return { ok: false, reason: 'cancelled' };
    if (session.status === WhatsAppFlowSessionStatus.EXPIRED || session.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };
    return { ok: true, session };
  }

  /** Keeps what a multi-screen form has so far (its offered lists, the order being built). False when the form is no longer open. */
  async saveContext(sessionId: string, context: Prisma.InputJsonValue, now: Date = new Date()): Promise<boolean> {
    const res = await this.prisma.whatsAppFlowSession.updateMany({
      where: { id: sessionId, status: WhatsAppFlowSessionStatus.OPEN, expiresAt: { gt: now } },
      data: { context },
    });
    return res.count === 1;
  }

  /** Open forms past their time become expired (status then says what is true, not only the expiry check). */
  async expireStale(now: Date = new Date()): Promise<number> {
    const res = await this.prisma.whatsAppFlowSession.updateMany({
      where: { status: WhatsAppFlowSessionStatus.OPEN, expiresAt: { lte: now } },
      data: { status: WhatsAppFlowSessionStatus.EXPIRED },
    });
    return res.count;
  }

  /** Sessions that are no longer open and are a week old go. */
  async purgeOld(now: Date = new Date()): Promise<number> {
    const res = await this.prisma.whatsAppFlowSession.deleteMany({
      where: { status: { not: WhatsAppFlowSessionStatus.OPEN }, createdAt: { lt: new Date(now.getTime() - PURGE_AFTER_MS) } },
    });
    return res.count;
  }
}

/** Keeps the table honest with two timers, as the link-token cleanup does (this codebase has no scheduler module). */
@Injectable()
export class FlowSessionCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FlowSessionCleanupService.name);
  private expireTimer?: NodeJS.Timeout;
  private purgeTimer?: NodeJS.Timeout;

  constructor(private readonly sessions: FlowSessionService) {}

  onModuleInit(): void {
    // Timers run outside any request, across every tenant: system access is explicit (#239).
    this.expireTimer = setInterval(() => void TenantContext.runWithSystemAccess(() => this.run('expire', () => this.sessions.expireStale())), EXPIRE_SWEEP_MS);
    this.purgeTimer = setInterval(() => void TenantContext.runWithSystemAccess(() => this.run('purge', () => this.sessions.purgeOld())), PURGE_SWEEP_MS);
    this.expireTimer.unref();
    this.purgeTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.expireTimer) clearInterval(this.expireTimer);
    if (this.purgeTimer) clearInterval(this.purgeTimer);
  }

  private async run(what: string, sweep: () => Promise<number>): Promise<void> {
    try {
      const count = await sweep();
      if (count > 0) this.logger.log(`Flow sessions: ${what} ${count}`);
    } catch (err) {
      this.logger.warn(`Flow session ${what} sweep failed: ${(err as Error).message}`);
    }
  }
}
