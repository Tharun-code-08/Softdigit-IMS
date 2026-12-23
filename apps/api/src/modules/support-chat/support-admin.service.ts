import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, SupportHelpStatus, SupportPriority, SupportSender, SupportStatus, type SupportConversation } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { SupportBotService } from './support-bot.service';
import { HelpStoreService } from './help/help-store.service';
import { SupportRoutingService } from './support-routing.service';
import { SupportNotifierService } from './support-notifier.service';
import { MESSAGE_MAX, NOTE_MAX, supportConfig } from './support-config';
import { ACTIVE_STATUSES, HUMAN_STATUSES } from './support-state';
import { addEvent, addMessage, lockConversation, openTicket, SYSTEM_TEXT, ticketRefOf, transition } from './support-store';

export const SUPPORT_QUEUES = ['attention', 'bot', 'unassigned', 'mine', 'pending', 'resolved', 'all'] as const;
export type SupportQueue = (typeof SUPPORT_QUEUES)[number];
export const SUPPORT_CATEGORIES = ['billing', 'bug', 'account', 'how-to', 'other'] as const;
export const CANNED_REPLIES_KEY = 'support.canned-replies';
export const SWEEP_LAST_RUN_KEY = 'support.sweep.last-run';

/** The packet's fields listed plainly, for the admin route's response. */
export type EscalationPacket = {
  id: string;
  ref: string;
  team: { id: string; name: string | null } | null;
  category: string | null;
  priority: SupportPriority;
  /** The bot's reason for handing over; the customer never saw it. */
  reason: string;
  /** AI-written; a lead to check against the transcript, not a fact. */
  summary: string | null;
  environment: unknown;
  toolTrace: unknown;
  articlesCited: string[];
  openQuestions: string[];
  resolvedAt: Date | null;
  createdAt: Date;
  /** The known common problem this ticket belongs to, when several conversations report the same one. */
  incident: { id: string; signature: string; companies: number; ticketCount: number; platformIncidentId: string | null } | null;
};

const toPacket =
  (teamNames: Map<string, string | null>) =>
  (
    row: Prisma.SupportEscalationGetPayload<{
      select: { id: true; seq: true; teamId: true; category: true; priority: true; reason: true; summary: true; environment: true; toolTrace: true; articlesCited: true; openQuestions: true; resolvedAt: true; createdAt: true; incident: { select: { id: true; signature: true; companies: true; ticketCount: true; platformIncidentId: true } } };
    }>,
  ): EscalationPacket => ({
    id: row.id,
    ref: ticketRefOf(row.seq),
    team: row.teamId ? { id: row.teamId, name: teamNames.get(row.teamId) ?? null } : null,
    category: row.category,
    priority: row.priority,
    reason: row.reason,
    summary: row.summary,
    environment: row.environment,
    toolTrace: row.toolTrace,
    articlesCited: row.articlesCited,
    openQuestions: row.openQuestions,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    incident: row.incident ? { id: row.incident.id, signature: row.incident.signature, companies: row.incident.companies, ticketCount: row.incident.ticketCount, platformIncidentId: row.incident.platformIncidentId } : null,
  });

export type ListFilters = {
  queue?: SupportQueue;
  q?: string;
  companyId?: string;
  teamId?: string;
  status?: SupportStatus;
  priority?: SupportPriority;
  category?: string;
  assigneeId?: string;
  cursor?: string;
  limit?: number;
};

const PRIORITY_RANK: Record<SupportPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
/** A rate over fewer instances looks like a trend; these small windows answer null instead. */
const METRIC_SAMPLE_MIN = 5;

const rate = (part: number, whole: number): number | null => (whole >= METRIC_SAMPLE_MIN ? Math.round((part / whole) * 1000) / 10 : null);

export const HELP_TITLE_MAX = 120;
export const HELP_KEYWORDS_MAX = 20;
export const HELP_STEPS_MAX = 30;
export const HELP_STEP_MAX = 500;
export const HELP_SUMMARY_MAX = 300;

/** A slug from a title, for an article the admin did not name: "Creating a Purchase Order" → create-a-purchase-order. */
export function helpSlugOf(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug.replace(/-+$/g, '') || 'article';
}

/** The saved article's content, validated once: the admin panel sends the same shape the bot reads. */
export type HelpInput = {
  title: string;
  category: string | null;
  keywords: string[];
  summary: string | null;
  steps: string[];
  status: SupportHelpStatus;
  sortOrder?: number;
};

export function validateHelpInput(rawInput: unknown): HelpInput {
  const input = typeof rawInput === 'object' && rawInput !== null ? (rawInput as Record<string, unknown>) : {};
  const title = String(input.title ?? '').trim();
  if (!title || title.length > HELP_TITLE_MAX) throw new BadRequestException(`A title is 1 to ${HELP_TITLE_MAX} characters.`);
  const keywords = Array.isArray(input.keywords) ? [...new Set(input.keywords.map((k) => String(k).trim().toLowerCase().slice(0, 30)).filter(Boolean))] : [];
  if (keywords.length > HELP_KEYWORDS_MAX) throw new BadRequestException(`Up to ${HELP_KEYWORDS_MAX} keywords.`);
  const summary = input.summary == null ? null : String(input.summary).trim();
  if (summary && summary.length > HELP_SUMMARY_MAX) throw new BadRequestException(`A summary can be up to ${HELP_SUMMARY_MAX} characters.`);
  const steps = Array.isArray(input.steps) ? input.steps.map((s) => String(s).trim()).filter(Boolean) : [];
  if (steps.length === 0) throw new BadRequestException('Write at least one step.');
  if (steps.length > HELP_STEPS_MAX) throw new BadRequestException(`Up to ${HELP_STEPS_MAX} steps.`);
  if (steps.some((step) => step.length > HELP_STEP_MAX)) throw new BadRequestException(`A step can be up to ${HELP_STEP_MAX} characters.`);
  const status = input.status === 'DRAFT' || input.status === 'ARCHIVED' ? input.status : SupportHelpStatus.PUBLISHED;
  const category = input.category == null ? null : String(input.category).trim().toLowerCase().slice(0, 40) || null;
  const sortOrder = input.sortOrder == null ? undefined : Number(input.sortOrder);
  return { title, category, keywords, summary: summary || null, steps, status, sortOrder: Number.isFinite(sortOrder) ? Math.floor(sortOrder as number) : undefined };
}

const listSelect = {
  id: true,
  status: true,
  priority: true,
  category: true,
  teamId: true,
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
  team: { select: { id: true, key: true, name: true } },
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
    private readonly routing: SupportRoutingService,
    private readonly helpStore: HelpStoreService,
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

  /** The active support teams, for the inbox's team filter. */
  async teams() {
    return this.routing.teams();
  }

  /** Every help article (any status), for the Control Center's knowledge-base editor. */
  async helpList(status?: SupportHelpStatus) {
    return this.sys(() =>
      this.prisma.supportHelpArticle.findMany({
        where: status ? { status } : {},
        orderBy: [{ status: 'asc' }, { sortOrder: 'asc' }, { updatedAt: 'desc' }],
        select: { id: true, slug: true, title: true, category: true, status: true, revision: true, sortOrder: true, updatedAt: true },
      }),
    );
  }

  /** One article with its revision history (newest first). */
  async helpGet(id: string) {
    const article = await this.sys(() =>
      this.prisma.supportHelpArticle.findUnique({
        where: { id },
        include: { revisions: { orderBy: { revision: 'desc' }, take: 20, select: { id: true, revision: true, title: true, status: true, createdAt: true } } },
      }),
    );
    if (!article) throw new NotFoundException('That help article does not exist.');
    return article;
  }

  /** Creates an article. Its slug (given, or from the title) is the bot's citation id, so a taken slug is a 409, not an overwrite. */
  async helpCreate(admin: RequestUser, input: unknown, slug?: string) {
    const clean = validateHelpInput(input);
    const chosen = slug?.trim() ? slug.trim().toLowerCase().slice(0, 60) : helpSlugOf(clean.title);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(chosen)) throw new BadRequestException('Use letters, numbers and dashes for the id.');
    try {
      const created = await this.sys(() => this.prisma.supportHelpArticle.create({ data: { slug: chosen, revision: 1, updatedById: admin.id, ...clean } }));
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_support_help_created',
        auditAction: AuditAction.CREATE,
        entityType: 'SupportHelpArticle',
        entityId: created.id,
        extra: { slug: created.slug, title: created.title, status: created.status },
      });
      this.helpStore.invalidate();
      void this.helpStore.reembed(created.id).catch(() => undefined);
      return created;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({ code: 'SUPPORT_HELP_SLUG_TAKEN', message: `An article with the id "${chosen}" already exists. Open and edit it instead.` });
      }
      throw err;
    }
  }

  /**
   * Saves an article: the previous content goes to a revision row first (the history never loses a step), and the bot's
   * cache is dropped, so the words reach it within seconds instead of its cache minute.
   */
  async helpUpdate(admin: RequestUser, id: string, input: unknown) {
    const clean = validateHelpInput(input);
    const { before, after, revisionId } = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await tx.supportHelpArticle.findUnique({ where: { id } });
        if (!locked) throw new NotFoundException('That help article does not exist.');
        const revision = await tx.supportHelpArticleRevision.create({
          data: { articleId: locked.id, revision: locked.revision, title: locked.title, category: locked.category, keywords: locked.keywords, summary: locked.summary, steps: locked.steps, status: locked.status, updatedById: admin.id },
        });
        const updated = await tx.supportHelpArticle.update({ where: { id }, data: { ...clean, revision: { increment: 1 }, updatedById: admin.id } });
        return { before: locked, after: updated, revisionId: revision.id };
      }),
    );
    this.helpStore.invalidate();
    void this.helpStore.reembed(id).catch(() => undefined);
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_support_help_updated',
      auditAction: AuditAction.UPDATE,
      entityType: 'SupportHelpArticle',
      entityId: id,
      oldValues: { revision: before.revision, status: before.status, title: before.title },
      extra: { revision: after.revision, status: after.status, title: after.title, revisionId },
    });
    return after;
  }

  async list(admin: RequestUser, filters: ListFilters) {
    const limit = Math.min(Math.max(filters.limit ?? 25, 1), 100);
    const q = filters.q?.trim().slice(0, 100);
    const where: Prisma.SupportConversationWhereInput = {
      AND: [
        this.queueWhere(filters.queue ?? 'attention', admin.id),
        filters.companyId ? { companyId: filters.companyId } : {},
        filters.teamId ? { teamId: filters.teamId } : {},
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
          team: { select: { id: true, key: true, name: true } },
        },
      });
      if (!conv) throw new NotFoundException('That support conversation does not exist.');
      const [messages, notes, events, membership, previous, escalationRows] = await Promise.all([
        this.prisma.supportMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 500 }),
        this.prisma.supportNote.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 200 }),
        this.prisma.supportEvent.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
        this.prisma.companyMembership.findFirst({ where: { companyId: conv.companyId, userId: conv.userId }, select: { role: { select: { name: true } } } }),
        this.prisma.supportConversation.count({ where: { userId: conv.userId, id: { not: id } } }),
        this.prisma.supportEscalation.findMany({ where: { conversationId: id }, orderBy: { seq: 'desc' }, take: 5, include: { incident: { select: { id: true, signature: true, companies: true, ticketCount: true, platformIncidentId: true } } } }),
      ]);
      const authors = await this.names([...notes.map((n) => n.authorId), ...messages.map((m) => m.authorId), ...events.map((e) => e.actorId)]);
      const active = escalationRows.some((e) => e.teamId) ? await this.routing.teams() : [];
      const nameOf = new Map(active.map((team) => [team.id, team.name]));
      const teamNames = new Map(escalationRows.flatMap((e) => (e.teamId ? [[e.teamId, nameOf.get(e.teamId) ?? null] as const] : [])));
      return {
        conversation: { ...conv, overdue: this.isOverdue(conv), heldByYou: conv.assigneeId === admin.id },
        customer: { ...conv.user, role: membership?.role.name ?? null, previousConversations: previous },
        messages: messages.map((m) => ({ ...m, authorName: m.authorId && m.sender === SupportSender.AGENT ? (authors.get(m.authorId) ?? null) : null })),
        notes: notes.map((n) => ({ ...n, authorName: authors.get(n.authorId) ?? null })),
        events: events.map((e) => ({ ...e, actorName: e.actorId ? (authors.get(e.actorId) ?? null) : null })),
        // The latest hand-over's packet first: what the customer reported, what the bot checked, and where it went.
        escalations: escalationRows.map(toPacket(teamNames)),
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
          const claimed = await tx.supportConversation.update({ where: { id }, data: { assigneeId: admin.id, version: { increment: 1 }, idleNotifiedAt: null } });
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

  /**
   * Releases a held chat back to the queue without replying: the holder was the wrong person, or the customer should wait
   * on the team, not on one person. Same shape as the sweep's auto-release, by the admin's hand.
   */
  async release(admin: RequestUser, id: string) {
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        this.refuseIfHeldByOther(locked, admin);
        const moved = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'admin', admin.id, this.cfg(), { assignee: { disconnect: true } }, { reason: 'admin_released' });
        const ticket = await openTicket(tx, moved, { teamId: moved.teamId, category: moved.category, reason: 'The agent released the chat back to the queue', priority: moved.priority });
        await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: `${SYSTEM_TEXT.agentReleased} Request ID: ${ticketRefOf(ticket.seq)}.` });
        return moved;
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, conv, 'platform_support_hand_back', AuditAction.UPDATE, { released: true });
    return conv;
  }

  /** Gives the chat back to the bot; it answers the customer's next message. */
  async handBack(admin: RequestUser, id: string) {    const conv = await this.sys(() =>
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
        const updated = await tx.supportConversation.update({ where: { id }, data: { assigneeId, version: { increment: 1 }, idleNotifiedAt: null } });
        await addEvent(tx, locked, 'assigned', admin.id, { from: locked.assigneeId, to: assigneeId, reason: reason?.trim().slice(0, 300) ?? null });
        return { before: locked, after: updated };
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, after, 'platform_support_assign', AuditAction.UPDATE, undefined, { assigneeId: before.assigneeId }, { assigneeId: after.assigneeId }, reason);
    return after;
  }

  async resolve(admin: RequestUser, id: string, resolutionCategory?: string, botWasRight?: boolean | null, rootCause?: string) {
    if (resolutionCategory && !(SUPPORT_CATEGORIES as readonly string[]).includes(resolutionCategory)) throw new BadRequestException('Unknown category.');
    const cleanCause = rootCause?.trim().slice(0, 500) || null;
    const conv = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        this.refuseIfHeldByOther(locked, admin);
        const data: Prisma.SupportConversationUpdateInput = { resolutionCategory: resolutionCategory ?? null };
        // Only a chat the bot worked on can be judged; a bot-free chat says nothing about the bot.
        if (botWasRight !== null && botWasRight !== undefined) data.botWasRight = locked.everHuman || locked.status === SupportStatus.PENDING_CUSTOMER ? botWasRight : null;
        data.rootCause = cleanCause;
        const moved = await transition(tx, locked, SupportStatus.RESOLVED, 'admin', admin.id, this.cfg(), data, { reason: 'admin_resolved' });
        await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.resolved });
        return moved;
      }),
    );
    this.bot.cancel(id);
    await this.log(admin, conv, 'platform_support_resolve', AuditAction.UPDATE, { botWasRight: conv.botWasRight, rootCause: conv.rootCause });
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

  /**
   * The support operation's numbers, over a window (the AI Command Center's support panels read this): how often the
   * bot finishes a chat without a person, what its answers were judged worth, and where the team's time goes. Every
   * rate with a small base is null rather than a confident-looking zero.
   */
  async metrics(admin: RequestUser, days = 30) {
    const since = new Date(Date.now() - days * 86_400_000);
    // Every read here spans all companies, so all of them run with system access (row rules hide other companies otherwise).
    const [conversations, escalations, resolvedCount, botOnly, ratings, thumbs, wrongReports, reopenRow, toolRows, firstResponse, ttrRow] = await this.sys(() => Promise.all([
      this.prisma.supportConversation.count({ where: { createdAt: { gte: since } } }),
      this.prisma.supportEscalation.count({ where: { createdAt: { gte: since } } }),
      this.prisma.supportConversation.count({ where: { resolvedAt: { gte: since } } }),
      this.prisma.supportConversation.count({ where: { resolvedAt: { gte: since }, everHuman: false } }),
      this.prisma.supportConversation.aggregate({ where: { rating: { not: null }, resolvedAt: { gte: since } }, _avg: { rating: true }, _count: { rating: true } }),
      this.prisma.supportMessage.groupBy({ by: ['helpful'], where: { sender: SupportSender.BOT, createdAt: { gte: since }, helpful: { not: null } }, _count: { helpful: true } }),
      this.prisma.supportConversation.count({ where: { resolvedAt: { gte: since }, botWasRight: false } }),
      this.prisma.$queryRaw<Array<{ n: bigint }>>`
          SELECT count(*) AS n FROM support_events
          WHERE type = 'status_changed' AND data->>'reason' IN ('customer_reopened', 'admin_reopened') AND created_at >= ${since}`,
      this.prisma.aiUsageLog.groupBy({ by: ['failed'], where: { purpose: 'SUPPORT', createdAt: { gte: since } }, _count: { failed: true } }),
      this.prisma.$queryRaw<Array<{ median: number | null; n: bigint }>>`
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (first_human_response_at - waiting_since)) / 60) AS median, count(*) AS n
          FROM support_conversations
          WHERE first_human_response_at IS NOT NULL AND waiting_since IS NOT NULL
            AND first_human_response_at >= waiting_since AND first_human_response_at >= ${since}`,
      this.prisma.$queryRaw<Array<{ median: number | null; n: bigint }>>`
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600 - paused_ms / 3600000.0) AS median, count(*) AS n
          FROM support_conversations WHERE resolved_at IS NOT NULL AND resolved_at >= ${since}`,
    ]));
    const thumb = (value: boolean): number => thumbs.find((row) => row.helpful === value)?._count.helpful ?? 0;
    const toolTotal = toolRows.reduce<number>((sum, row) => sum + row._count.failed, 0);
    const toolFailed = toolRows.find((row) => row.failed)?._count.failed ?? 0;
    const resolvedTtr = Number(ttrRow[0]?.n ?? 0);
    return {
      days,
      // Volume and hand-off: what arrived, how often it needed a person, how that looks next to the whole.
      conversations,
      handovers: escalations,
      escalationRate: rate(escalations, conversations),
      // Outcomes: resolved without a person (the bot's own finishes), how often resolved chats came back.
      resolved: resolvedCount,
      botResolved: botOnly,
      botResolutionRate: rate(botOnly, resolvedCount),
      reopens: Number(reopenRow[0]?.n ?? 0),
      // The bot's answers, by its readers and by the person who resolved the chat.
      helpfulness: { up: thumb(true), down: thumb(false) },
      wrongAnswerReports: wrongReports,
      toolFailureRate: toolTotal > 0 ? rate(toolFailed, toolTotal) : null,
      // The team: how fast a person answers and how long a resolution takes (paused waits excluded).
      csat: { average: ratings._avg.rating ? Math.round(Number(ratings._avg.rating) * 10) / 10 : null, count: ratings._count.rating },
      firstResponseMedianMinutes: firstResponse[0]?.median !== null && Number(firstResponse[0]?.n ?? 0) >= METRIC_SAMPLE_MIN ? Math.round(Number(firstResponse[0].median)) : null,
      resolutionMedianHours: ttrRow[0]?.median !== null && resolvedTtr >= METRIC_SAMPLE_MIN ? Math.round(Number(ttrRow[0].median) * 10) / 10 : null,
    };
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
      // What the support team decided about a chat (priority, tags, who holds it, root cause, whether the assistant was
      // right) is theirs: the workspace's copy says what was done and by whom, and nothing else.
      tenantValues: {},
    });
  }
}
