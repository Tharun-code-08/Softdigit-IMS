import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, SupportPriority, SupportSender, SupportStatus, type SupportConversation } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { SupportBotService } from './support-bot.service';
import { SupportNotifierService } from './support-notifier.service';
import { MESSAGE_MAX, NOTE_MAX, supportConfig } from './support-config';
import { ACTIVE_STATUSES, HUMAN_STATUSES } from './support-state';
import { addEvent, addMessage, lockConversation, SYSTEM_TEXT, transition } from './support-store';

export const SUPPORT_QUEUES = ['attention', 'bot', 'unassigned', 'mine', 'pending', 'resolved', 'all'] as const;
export type SupportQueue = (typeof SUPPORT_QUEUES)[number];
export const SUPPORT_CATEGORIES = ['billing', 'bug', 'account', 'how-to', 'other'] as const;
export const CANNED_REPLIES_KEY = 'support.canned-replies';
export const SWEEP_LAST_RUN_KEY = 'support.sweep.last-run';

export type ListFilters = {
  queue?: SupportQueue;
  q?: string;
  companyId?: string;
  status?: SupportStatus;
  priority?: SupportPriority;
  category?: string;
  assigneeId?: string;
  cursor?: string;
  limit?: number;
};

const PRIORITY_RANK: Record<SupportPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

const listSelect = {
  id: true,
  status: true,
  priority: true,
  category: true,
  tags: true,
  subject: true,
  lastMessageAt: true,
  waitingSince: true,
  firstResponseDueAt: true,
  firstHumanResponseAt: true,
  createdAt: true,
  version: true,
  company: { select: { id: true, companyName: true, companyCode: true, subscriptionPlan: true } },
  user: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
} satisfies Prisma.SupportConversationSelect;

/**
 * The platform admin's side of support (the Control Center inbox). Runs with system access behind PlatformAdminGuard.
 * Every action records a support event (the conversation's timeline) and a platform audit row (no message text).
 * Take-over is a claim: while one admin holds a chat the other cannot reply in it or take it, only reassign it.
 */
@Injectable()
export class SupportAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly bot: SupportBotService,
    private readonly audit: PlatformAuditService,
    @Optional() private readonly notifier?: SupportNotifierService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private queueWhere(queue: SupportQueue, adminId: string): Prisma.SupportConversationWhereInput {
    switch (queue) {
      case 'attention':
        return { status: SupportStatus.WAITING_HUMAN };
      case 'bot':
        return { status: SupportStatus.BOT };
      case 'unassigned':
        return { status: { in: HUMAN_STATUSES }, assigneeId: null };
      case 'mine':
        return { status: { in: [SupportStatus.HUMAN, SupportStatus.PENDING_CUSTOMER, SupportStatus.WAITING_HUMAN] }, assigneeId: adminId };
      case 'pending':
        return { status: SupportStatus.PENDING_CUSTOMER };
      case 'resolved':
        return { status: { in: [SupportStatus.RESOLVED, SupportStatus.CLOSED] } };
      default:
        return {};
    }
  }

  async list(admin: RequestUser, filters: ListFilters) {
    const limit = Math.min(Math.max(filters.limit ?? 25, 1), 100);
    const q = filters.q?.trim().slice(0, 100);
    const where: Prisma.SupportConversationWhereInput = {
      AND: [
        this.queueWhere(filters.queue ?? 'attention', admin.id),
        filters.companyId ? { companyId: filters.companyId } : {},
        filters.status ? { status: filters.status } : {},
        filters.priority ? { priority: filters.priority } : {},
        filters.category ? { category: filters.category } : {},
        filters.assigneeId ? { assigneeId: filters.assigneeId } : {},
        q
          ? {
              OR: [
                { subject: { contains: q, mode: 'insensitive' } },
                { company: { companyName: { contains: q, mode: 'insensitive' } } },
                { company: { companyCode: { contains: q, mode: 'insensitive' } } },
                { user: { name: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const rows = await this.sys(() =>
      this.prisma.supportConversation.findMany({
        where,
        select: listSelect,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
      }),
    );
    const page = rows.slice(0, limit);
    const now = Date.now();
    const items = page
      .map((row) => ({ ...row, overdue: this.isOverdue(row, now) }))
      // Within a page: the most urgent first, then overdue, then newest activity.
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || Number(b.overdue) - Number(a.overdue) || b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
    return { items, nextCursor: rows.length > limit ? page[page.length - 1].id : null };
  }

  private isOverdue(row: { status: SupportStatus; firstResponseDueAt: Date | null; firstHumanResponseAt: Date | null }, now = Date.now()) {
    return row.status === SupportStatus.WAITING_HUMAN && !row.firstHumanResponseAt && Boolean(row.firstResponseDueAt) && row.firstResponseDueAt!.getTime() < now;
  }

  /** The number in each queue, overdue chats, and when the support sweep last ran (to spot a stopped job). */
  async counts(admin: RequestUser) {
    return this.sys(async () => {
      const [entries, overdue, lastRun] = await Promise.all([
        Promise.all(SUPPORT_QUEUES.filter((q) => q !== 'all').map(async (queue) => [queue, await this.prisma.supportConversation.count({ where: this.queueWhere(queue, admin.id) })] as const)),
        this.prisma.supportConversation.count({
          where: { status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: new Date() } },
        }),
        this.prisma.systemSetting.findUnique({ where: { key: SWEEP_LAST_RUN_KEY }, select: { value: true } }),
      ]);
      return { queues: Object.fromEntries(entries), overdue, sweepLastRunAt: typeof lastRun?.value === 'string' ? lastRun.value : null };
    });
  }

  /** One conversation with everything the inbox shows: transcript, notes, timeline and the customer's context. */
  async detail(admin: RequestUser, id: string) {
    return this.sys(async () => {
      const conv = await this.prisma.supportConversation.findUnique({
        where: { id },
        include: {
          company: { select: { id: true, companyName: true, companyCode: true, subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, isActive: true } },
          user: { select: { id: true, name: true, email: true } },
          assignee: { select: { id: true, name: true } },
        },
      });
      if (!conv) throw new NotFoundException('That support conversation does not exist.');
      const [messages, notes, events, membership, previous] = await Promise.all([
        this.prisma.supportMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 500 }),
        this.prisma.supportNote.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 200 }),
        this.prisma.supportEvent.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
        this.prisma.companyMembership.findFirst({ where: { companyId: conv.companyId, userId: conv.userId }, select: { role: { select: { name: true } } } }),
        this.prisma.supportConversation.count({ where: { userId: conv.userId, id: { not: id } } }),
      ]);
      const authors = await this.names([...notes.map((n) => n.authorId), ...messages.map((m) => m.authorId), ...events.map((e) => e.actorId)]);
      return {
        conversation: { ...conv, overdue: this.isOverdue(conv), heldByYou: conv.assigneeId === admin.id },
        customer: { ...conv.user, role: membership?.role.name ?? null, previousConversations: previous },
        messages: messages.map((m) => ({ ...m, authorName: m.authorId && m.sender === SupportSender.AGENT ? (authors.get(m.authorId) ?? null) : null })),
        notes: notes.map((n) => ({ ...n, authorName: authors.get(n.authorId) ?? null })),
        events: events.map((e) => ({ ...e, actorName: e.actorId ? (authors.get(e.actorId) ?? null) : null })),
      };
    });
  }

  async messagesAfter(id: string, after?: string) {
    return this.sys(async () => {
      const conv = await this.prisma.supportConversation.findUnique({ where: { id }, select: { id: true, status: true, version: true, assigneeId: true } });
      if (!conv) throw new NotFoundException('That support conversation does not exist.');
      const cursor = after ? await this.prisma.supportMessage.findFirst({ where: { id: after, conversationId: id }, select: { createdAt: true } }) : null;
      const messages = await this.prisma.supportMessage.findMany({
        where: { conversationId: id, ...(cursor ? { createdAt: { gt: cursor.createdAt } } : {}) },
        orderBy: { createdAt: 'asc' },
        take: 200,
      });
      return { conversation: conv, messages };
    });
  }

  /** Takes the chat: the bot stops (its reply in flight is discarded) and this admin holds it. */
  async takeOver(admin: RequestUser, id: string) {
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        this.refuseIfHeldByOther(locked, admin);
        if (locked.status === SupportStatus.BOT || locked.status === SupportStatus.WAITING_HUMAN) {
          const moved = await transition(tx, locked, SupportStatus.HUMAN, 'admin', admin.id, this.cfg(), { assignee: { connect: { id: admin.id } } }, { reason: 'take_over' });
          await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.agentJoined });
          return moved;
        }
        if (locked.status === SupportStatus.HUMAN || locked.status === SupportStatus.PENDING_CUSTOMER) {
          if (locked.assigneeId === admin.id) return locked;
          const claimed = await tx.supportConversation.update({ where: { id }, data: { assigneeId: admin.id, version: { increment: 1 } } });
          await addEvent(tx, claimed, 'assigned', admin.id, { from: null, to: admin.id, reason: 'take_over' });
          return claimed;
        }
        throw new ConflictException({ code: 'SUPPORT_INVALID_TRANSITION', message: 'This conversation is finished. Reopen it first.' });
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, conv, 'platform_support_take_over', AuditAction.UPDATE);
    return conv;
  }

  /** Gives the chat back to the bot; it answers the customer's next message. */
  async handBack(admin: RequestUser, id: string) {
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        this.refuseIfHeldByOther(locked, admin);
        const moved = await transition(tx, locked, SupportStatus.BOT, 'admin', admin.id, this.cfg(), {}, { reason: 'hand_back' });
        await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.handedBack });
        return moved;
      }),
    );
    await this.log(admin, conv, 'platform_support_hand_back', AuditAction.UPDATE);
    return conv;
  }

  /** A reply to the customer. Only by the admin holding the chat; the chat then waits for the customer. */
  async reply(admin: RequestUser, id: string, input: { body: string; clientKey: string }) {
    const body = input.body.trim();
    if (!body || body.length > MESSAGE_MAX) throw new BadRequestException(`A reply is 1 to ${MESSAGE_MAX} characters.`);
    const result = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        let locked = await lockConversation(tx, id);
        if (locked.assigneeId !== admin.id || (locked.status !== SupportStatus.HUMAN && locked.status !== SupportStatus.PENDING_CUSTOMER)) {
          // A retry of a reply that was already saved is answered with it, whatever happened since.
          const prior = await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: id, clientKey: input.clientKey } } });
          if (prior) return { conv: locked, message: prior, duplicate: true };
          throw new ConflictException({ code: 'SUPPORT_NOT_HELD', message: 'Take over this conversation before replying.' });
        }
        const now = new Date();
        const { message, duplicate } = await addMessage(tx, locked, { sender: SupportSender.AGENT, body, authorId: admin.id, clientKey: input.clientKey }, now);
        if (duplicate) return { conv: locked, message, duplicate };
        if (!locked.firstHumanResponseAt) {
          locked = await tx.supportConversation.update({ where: { id }, data: { firstHumanResponseAt: now, firstResponseDueAt: null } });
        }
        if (locked.status === SupportStatus.HUMAN) {
          locked = await transition(tx, locked, SupportStatus.PENDING_CUSTOMER, 'admin', admin.id, this.cfg(), {}, { reason: 'agent_replied' }, now);
        }
        return { conv: locked, message, duplicate };
      }),
    );
    if (!result.duplicate) {
      await this.log(admin, result.conv, 'platform_support_reply', AuditAction.CREATE, { messageId: result.message.id });
      await this.notifier?.customerReplied(result.conv);
    }
    return result;
  }

  /** An internal note: seen only in the Control Center. */
  async addNote(admin: RequestUser, id: string, text: string) {
    const body = text.trim();
    if (!body || body.length > NOTE_MAX) throw new BadRequestException(`A note is 1 to ${NOTE_MAX} characters.`);
    const note = await this.sys(async () => {
      const conv = await this.prisma.supportConversation.findUnique({ where: { id }, select: { id: true, companyId: true } });
      if (!conv) throw new NotFoundException('That support conversation does not exist.');
      return this.prisma.$transaction(async (tx) => {
        const row = await tx.supportNote.create({ data: { conversationId: id, companyId: conv.companyId, authorId: admin.id, body } });
        await addEvent(tx, conv, 'note_added', admin.id, { noteId: row.id });
        return row;
      });
    });
    // Platform trail only: the tenant's audit log must not reveal that an internal note exists.
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_support_note',
      auditAction: AuditAction.CREATE,
      companyId: note.companyId,
      entityType: 'SupportConversation',
      entityId: id,
      extra: { noteId: note.id },
      tenantCopy: false,
    });
    return note;
  }

  async update(admin: RequestUser, id: string, input: { priority?: SupportPriority; category?: string | null; tags?: string[] }) {
    const tags = input.tags?.map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean);
    if (tags && tags.length > 10) throw new BadRequestException('Up to 10 tags.');
    if (input.category && !(SUPPORT_CATEGORIES as readonly string[]).includes(input.category)) throw new BadRequestException('Unknown category.');
    const { before, after } = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        const data: Prisma.SupportConversationUpdateInput = {};
        if (input.priority) data.priority = input.priority;
        if (input.category !== undefined) data.category = input.category;
        if (tags) data.tags = [...new Set(tags)];
        const updated = await tx.supportConversation.update({ where: { id }, data });
        await addEvent(tx, locked, 'updated', admin.id, { priority: updated.priority, category: updated.category, tags: updated.tags });
        return { before: locked, after: updated };
      }),
    );
    await this.log(admin, after, 'platform_support_update', AuditAction.UPDATE, undefined, { priority: before.priority, category: before.category, tags: before.tags }, { priority: after.priority, category: after.category, tags: after.tags });
    return after;
  }

  /** Assigns the chat to a platform admin, or unassigns it (null). A reason is required to move it from someone else. */
  async assign(admin: RequestUser, id: string, assigneeId: string | null, reason?: string) {
    if (assigneeId) await this.requirePlatformAdminUser(assigneeId);
    const { before, after } = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        if (!ACTIVE_STATUSES.includes(locked.status)) throw new ConflictException('Only an open conversation can be assigned.');
        if (locked.assigneeId && locked.assigneeId !== admin.id && locked.assigneeId !== assigneeId && !reason?.trim()) {
          throw new BadRequestException('Say why you are moving a conversation someone else holds.');
        }
        const updated = await tx.supportConversation.update({ where: { id }, data: { assigneeId, version: { increment: 1 } } });
        await addEvent(tx, locked, 'assigned', admin.id, { from: locked.assigneeId, to: assigneeId, reason: reason?.trim().slice(0, 300) ?? null });
        return { before: locked, after: updated };
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, after, 'platform_support_assign', AuditAction.UPDATE, undefined, { assigneeId: before.assigneeId }, { assigneeId: after.assigneeId }, reason);
    return after;
  }

  async resolve(admin: RequestUser, id: string, resolutionCategory?: string) {
    if (resolutionCategory && !(SUPPORT_CATEGORIES as readonly string[]).includes(resolutionCategory)) throw new BadRequestException('Unknown category.');
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        this.refuseIfHeldByOther(locked, admin);
        const moved = await transition(tx, locked, SupportStatus.RESOLVED, 'admin', admin.id, this.cfg(), { resolutionCategory: resolutionCategory ?? null }, { reason: 'admin_resolved' });
        await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.resolved });
        return moved;
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, conv, 'platform_support_resolve', AuditAction.UPDATE);
    return conv;
  }

  async reopen(admin: RequestUser, id: string) {
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        const moved = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'admin', admin.id, this.cfg(), {}, { reason: 'admin_reopened' });
        await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.reopened });
        return moved;
      }),
    );
    await this.log(admin, conv, 'platform_support_reopen', AuditAction.UPDATE);
    return conv;
  }

  /** The platform admins (for assignment): the allowlisted emails that have an active account. */
  async admins() {
    const emails = [...parsePlatformAdminEmailsFromConfig(this.config)];
    if (emails.length === 0) return [];
    return this.sys(() =>
      this.prisma.user.findMany({
        where: { email: { in: emails, mode: 'insensitive' }, isActive: true, deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    );
  }

  async cannedReplies(): Promise<Array<{ id: string; title: string; body: string }>> {
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: CANNED_REPLIES_KEY }, select: { value: true } }));
    return Array.isArray(row?.value) ? (row.value as Array<{ id: string; title: string; body: string }>) : [];
  }

  async setCannedReplies(admin: RequestUser, replies: Array<{ id: string; title: string; body: string }>) {
    const clean = replies.map((r) => ({ id: r.id, title: r.title.trim().slice(0, 80), body: r.body.trim().slice(0, MESSAGE_MAX) })).filter((r) => r.title && r.body);
    if (clean.length > 50) throw new BadRequestException('Up to 50 saved replies.');
    const before = await this.cannedReplies();
    await this.sys(() =>
      this.prisma.systemSetting.upsert({
        where: { key: CANNED_REPLIES_KEY },
        create: { key: CANNED_REPLIES_KEY, value: clean, createdById: admin.id, updatedById: admin.id },
        update: { value: clean, updatedById: admin.id },
      }),
    );
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_support_canned_replies_set',
      auditAction: AuditAction.UPDATE,
      entityType: 'SupportCannedReplies',
      entityId: CANNED_REPLIES_KEY,
      oldValues: { count: before.length },
      extra: { count: clean.length },
    });
    return clean;
  }

  private refuseIfHeldByOther(conv: SupportConversation, admin: RequestUser) {
    if (conv.assigneeId && conv.assigneeId !== admin.id && (conv.status === SupportStatus.HUMAN || conv.status === SupportStatus.PENDING_CUSTOMER)) {
      throw new ConflictException({ code: 'SUPPORT_HELD_BY_OTHER', message: 'Another admin holds this conversation. Ask them, or reassign it with a reason.' });
    }
  }

  private async requirePlatformAdminUser(userId: string) {
    const admins = await this.admins();
    if (!admins.some((a) => a.id === userId)) throw new BadRequestException('Conversations can be assigned only to a platform admin.');
  }

  private async names(ids: Array<string | null>): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private cfg() {
    return supportConfig(this.config);
  }

  private async log(
    admin: RequestUser,
    conv: Pick<SupportConversation, 'id' | 'companyId'>,
    action: PlatformAuditAction,
    auditAction: AuditAction,
    extra?: Record<string, unknown>,
    oldValues?: Record<string, unknown>,
    newValues?: Record<string, unknown>,
    reason?: string,
  ) {
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action,
      auditAction,
      companyId: conv.companyId,
      entityType: 'SupportConversation',
      entityId: conv.id,
      oldValues,
      reason: reason?.trim() || undefined,
      extra: { ...extra, ...newValues },
    });
  }
}
