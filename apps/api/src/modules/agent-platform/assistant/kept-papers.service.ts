import { Injectable } from '@nestjs/common';
import { AssistantOutcome, MessageDirection, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MESSAGE_SELECT, pageOf, toMessageView, type BegunTurn } from './assistant-chats.service';
import { keptPaper, type KeptPaper } from './kept-paper';

/** A paper that still waits for the try that asks for it, and who sent it. */
export type WaitingPaper = { turn: Extract<BegunTurn, { state: 'new' | 'retry' }>; paper: KeptPaper; userId: string };

/** The papers that wait to be read, as their messages keep them (kept-paper.ts). */
@Injectable()
export class KeptPapersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Gives the turn to a new try, if it still waits and its try is still `before` (null: none yet). Of two that take it at once
   * only one gets it, so a paper has one job.
   */
  claim(messageId: string, before: string | null, paper: KeptPaper): Promise<boolean> {
    return this.change(messageId, before, { paper });
  }

  /** The time a reading is waited for counts from now: the apps and the server take a question for dead ten minutes after it. */
  restartClock(messageId: string, attempt: string): Promise<boolean> {
    return this.change(messageId, attempt, {});
  }

  private change(messageId: string, attempt: string | null, more: { paper?: KeptPaper }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM messages WHERE id = ${messageId}::uuid FOR UPDATE`;
      const row = await tx.message.findUnique({ where: { id: messageId }, select: { outcome: true, payload: true } });
      if (row?.outcome !== AssistantOutcome.PENDING || (keptPaper(row.payload)?.attempt ?? null) !== attempt) return false;
      const kept = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload : {};
      await tx.message.update({ where: { id: messageId }, data: { payload: { ...kept, ...more, askedAt: new Date().toISOString() } as Prisma.InputJsonValue } });
      return true;
    });
  }

  /** The paper of a message, if it still waits for this try: not answered, not given to a newer try, and its chat is there. */
  async find(messageId: string, attempt: string): Promise<WaitingPaper | null> {
    const row = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { ...MESSAGE_SELECT, conversation: { select: { id: true, title: true, deletedAt: true, userChannelLinkId: true, userChannelLink: { select: { userId: true } } } } },
    });
    const paper = keptPaper(row?.payload);
    if (!row?.turnId || row.direction !== MessageDirection.IN || row.outcome !== AssistantOutcome.PENDING || paper?.attempt !== attempt) return null;
    const { id, title, deletedAt, userChannelLinkId: linkId, userChannelLink } = row.conversation;
    if (deletedAt || !title) return null;
    const page = pageOf(row.payload);
    return {
      turn: { state: 'retry', chat: { id, title, linkId, deletedAt }, turnId: row.turnId, userMessage: toMessageView(row), ...(page ? { page } : {}) },
      paper,
      userId: userChannelLink.userId,
    };
  }
}
