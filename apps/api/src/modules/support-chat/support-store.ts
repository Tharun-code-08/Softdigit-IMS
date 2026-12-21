import { NotFoundException } from '@nestjs/common';
import { SupportSender, SupportStatus, SupportPriority, Prisma, type SupportConversation, type SupportEscalation, type SupportMessage } from '@prisma/client';
import type { SupportConfig } from './support-config';
import { ticketRefOf } from './support-ticket';
import { assertTransition, type SupportActor } from './support-state';

export { ticketRefOf };

/** A transaction client (or the Prisma service) with the support tables. */
export type SupportDb = Prisma.TransactionClient;

/**
 * Locks the conversation row for the rest of the transaction (SELECT ... FOR UPDATE) and returns it. Every write that
 * depends on the status (a bot reply, a take-over, a customer message) goes through this, so two of them can never
 * interleave: whichever locks second sees the first one's result.
 */
export async function lockConversation(tx: SupportDb, id: string): Promise<SupportConversation> {
  await tx.$queryRaw`SELECT 1 FROM support_conversations WHERE id = ${id}::uuid FOR UPDATE`;
  const row = await tx.supportConversation.findUnique({ where: { id } });
  if (!row) throw new NotFoundException('That support conversation does not exist.');
  return row;
}

  /** The field changes a status move brings, besides the status itself (clocks, flags, the version). */
/** The field changes a status move brings, besides the status itself (clocks, flags, the version). */
export function transitionData(conv: SupportConversation, to: SupportStatus, now: Date, config: Pick<SupportConfig, 'firstResponseMinutes'>): Prisma.SupportConversationUpdateInput {
  const data: Prisma.SupportConversationUpdateInput = { status: to, version: { increment: 1 } };
  if (to === SupportStatus.HUMAN || to === SupportStatus.PENDING_CUSTOMER) {
    // A new hold or a reply in it: the idle-agent clock (and its warning) starts over.
    data.idleNotifiedAt = null;
  }
  if (conv.status === SupportStatus.PENDING_CUSTOMER && conv.pendingSince) {
    data.pausedMs = conv.pausedMs + Math.max(0, now.getTime() - conv.pendingSince.getTime());
    data.pendingSince = null;
  }
  switch (to) {
    case SupportStatus.WAITING_HUMAN:
      data.waitingSince = now;
      data.overdueNotifiedAt = null;
      // The first-response clock runs only until a person has replied once.
      data.firstResponseDueAt = conv.firstHumanResponseAt ? null : new Date(now.getTime() + config.firstResponseMinutes * 60_000);
      data.resolvedAt = null;
      break;
    case SupportStatus.HUMAN:
      data.everHuman = true;
      break;
    case SupportStatus.PENDING_CUSTOMER:
      data.pendingSince = now;
      break;
    case SupportStatus.BOT:
      data.resolvedAt = null;
      data.assignee = { disconnect: true };
      break;
    case SupportStatus.RESOLVED:
      data.resolvedAt = now;
      break;
    case SupportStatus.CLOSED:
      data.closedAt = now;
      break;
  }
  return data;
}

export async function addEvent(tx: SupportDb, conv: Pick<SupportConversation, 'id' | 'companyId'>, type: string, actorId: string | null, data?: Prisma.InputJsonValue): Promise<void> {
  await tx.supportEvent.create({ data: { conversationId: conv.id, companyId: conv.companyId, type, actorId, data } });
}

/** Moves a locked conversation to `to`, if `actor` may, and records the event. Returns the updated row. */
export async function transition(
  tx: SupportDb,
  conv: SupportConversation,
  to: SupportStatus,
  actor: SupportActor,
  actorId: string | null,
  config: Pick<SupportConfig, 'firstResponseMinutes'>,
  extra: Prisma.SupportConversationUpdateInput = {},
  eventData: Record<string, Prisma.InputJsonValue | null> = {},
  now = new Date(),
): Promise<SupportConversation> {
  assertTransition(conv.status, to, actor);
  const updated = await tx.supportConversation.update({ where: { id: conv.id }, data: { ...transitionData(conv, to, now, config), ...extra } });
  await addEvent(tx, conv, 'status_changed', actorId, { from: conv.status, to, by: actor, ...eventData });
  if (conv.status === SupportStatus.WAITING_HUMAN && to !== SupportStatus.WAITING_HUMAN) await closeTickets(tx, conv, now);
  return updated;
}

/** One hand-over ticket. `reason` is for the team, never shown to the customer; `summary` is marked AI-written. */
export type TicketInput = {
  teamId: string | null;
  category: string | null;
  /** The team's reason for the hand-over (a few words). */
  reason: string;
  /** Raised priority, when routing or the bot decided the issue is larger than normal. */
  priority?: SupportPriority;
  /** The AI-written summary; the packet marks it as a lead, not a fact. */
  summary?: string | null;
  /** Plan and subscription facts, plus the identifiers the chat established. */
  environment?: Prisma.InputJsonValue;
  /** What the bot checked, one tool call at a time. */
  trace?: Prisma.InputJsonValue;
  /** Help articles cited to the customer during the chat. */
  cited?: string[];
  /** What is still unclear; the agent's first questions. */
  questions?: string[];
  /** The detected common problem this ticket belongs to, when the bot recognised it. */
  incidentId?: string | null;
};

/**
 * Opens a ticket: an escalation row with the context packet, the conversation stamped with the team, and a `escalated`
 * event whose data names the ticket (SUP-<seq>). Only inside a transaction that already re-checked the conversation's
 * state, so a chat handed over twice by racing paths gets two tickets, each recording what that path knew.
 */
export async function openTicket(
  tx: SupportDb,
  conv: Pick<SupportConversation, 'id' | 'companyId'>,
  input: TicketInput,
  now = new Date(),
): Promise<SupportEscalation> {
  const row = await tx.supportEscalation.create({
    data: {
      conversationId: conv.id,
      companyId: conv.companyId,
      teamId: input.teamId,
      category: input.category,
      priority: input.priority ?? SupportPriority.NORMAL,
      reason: input.reason.slice(0, 300),
      summary: input.summary ?? null,
      environment: input.environment ?? Prisma.JsonNull,
      toolTrace: input.trace ?? Prisma.JsonNull,
      articlesCited: input.cited ?? [],
      openQuestions: input.questions ?? [],
      incidentId: input.incidentId ?? null,
      createdAt: now,
    },
  });
  if (input.teamId) await tx.supportConversation.update({ where: { id: conv.id }, data: { teamId: input.teamId } });
  await addEvent(tx, conv, 'escalated', null, {
    ref: ticketRefOf(row.seq),
    team: input.teamId,
    reason: row.reason.slice(0, 200),
    category: row.category,
    priority: row.priority,
  });
  return row;
}

/** Closes the conversation's open tickets: a person picked it up, it went back to the bot, or it was resolved. */
export async function closeTickets(tx: SupportDb, conv: Pick<SupportConversation, 'id' | 'companyId'>, now = new Date()): Promise<number> {
  const closed = await tx.supportEscalation.updateMany({ where: { conversationId: conv.id, resolvedAt: null }, data: { resolvedAt: now } });
  return closed.count;
}

/**
 * Adds a message once: a second send with the same client key (a retry after a lost response) returns the first.
 * Uses a savepoint-free check-then-insert; the unique index (conversation, client key) is the backstop.
 */
export async function addMessage(
  tx: SupportDb,
  conv: Pick<SupportConversation, 'id' | 'companyId'>,
  input: { sender: SupportSender; body: string; authorId?: string | null; clientKey?: string | null; citations?: string[] },
  now = new Date(),
): Promise<{ message: SupportMessage; duplicate: boolean }> {
  if (input.clientKey) {
    const existing = await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: conv.id, clientKey: input.clientKey } } });
    if (existing) return { message: existing, duplicate: true };
  }
  const message = await tx.supportMessage.create({
    data: {
      conversationId: conv.id,
      companyId: conv.companyId,
      sender: input.sender,
      body: input.body,
      authorId: input.authorId ?? null,
      clientKey: input.clientKey ?? null,
      citations: input.citations ?? [],
      createdAt: now,
    },
  });
  await tx.supportConversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } });
  return { message, duplicate: false };
}

/** Customer-facing text for the system messages, kept in one place. */
export const SYSTEM_TEXT = {
  /** A ticket was created (SUP-<seq>) and routed; the team's name is shown when routing found one. */
  ticket: (ref: string, teamName: string | null) =>
    `Your request has been passed to our ${teamName ?? 'support'} team. Request ID: ${ref}. You can keep sending messages here; everything you add stays with the request.`,
  /** A ticket was created without routing (no team found): the team decides who takes it. */
  ticketUnrouted: (ref: string) =>
    `Your request has been created and is waiting for a person. Request ID: ${ref}. You can keep sending messages here; everything you add stays with the request.`,
  /** The agent who held the chat had to leave; the chat is back in the queue. */
  agentReleased: 'The person who had your chat had to step away, so it is back with our team. A person will reply here as soon as one is free.',
  botEscalated: 'I have passed this to the SoftDigit team. A person will reply here.',
  aiUnavailable: 'Our assistant is not available right now, so your message has gone to the SoftDigit team. A person will reply here.',
  botSlow: 'This is taking longer than it should, so your message has gone to the SoftDigit team. A person will reply here.',
  agentJoined: 'A member of the SoftDigit team has joined the chat.',
  handedBack: 'The SoftDigit assistant is answering again. Ask for a person at any time.',
  resolved: 'This conversation has been marked as resolved. Reopen it if you still need help.',
  reopened: 'This conversation has been reopened.',
} as const;
