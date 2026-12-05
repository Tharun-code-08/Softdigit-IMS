import { NotFoundException } from '@nestjs/common';
import { Prisma, SupportSender, SupportStatus, type SupportConversation, type SupportMessage } from '@prisma/client';
import type { SupportConfig } from './support-config';
import { assertTransition, type SupportActor } from './support-state';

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
export function transitionData(conv: SupportConversation, to: SupportStatus, now: Date, config: Pick<SupportConfig, 'firstResponseMinutes'>): Prisma.SupportConversationUpdateInput {
  const data: Prisma.SupportConversationUpdateInput = { status: to, version: { increment: 1 } };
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
  return updated;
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
  handedOver: 'You asked for a person. Someone from the SoftDigit team will reply here; you can keep adding details meanwhile.',
  botEscalated: 'I have passed this to the SoftDigit team. A person will reply here.',
  aiUnavailable: 'Our assistant is not available right now, so your message has gone to the SoftDigit team. A person will reply here.',
  botSlow: 'This is taking longer than it should, so your message has gone to the SoftDigit team. A person will reply here.',
  agentJoined: 'A member of the SoftDigit team has joined the chat.',
  handedBack: 'The SoftDigit assistant is answering again. Ask for a person at any time.',
  resolved: 'This conversation has been marked as resolved. Reopen it if you still need help.',
  reopened: 'This conversation has been reopened.',
} as const;
