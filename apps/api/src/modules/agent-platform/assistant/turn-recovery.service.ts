import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssistantOutcome, ChatMessageStatus, MessageDirection } from '@prisma/client';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { REPLIES } from '../ai/ai-orchestrator.service';
import { UserAllowanceService } from '../ai/usage/user-allowance.service';
import { AssistantChatsService, askedAtOf } from './assistant-chats.service';
import { keptPaper } from './kept-paper';
import { PaperReadingService } from './paper-reading.service';

/** A question older than this is left as it is. The apps offer to ask it again anyway, and its chat would jump to the top of the list. */
const RECENT_MS = 24 * 60 * 60_000;
const MOST = 1_000;

/**
 * What a stopped server left open is ended when the next one starts: the holds on the allowance of the turns it was answering, and
 * its questions, which then say that they were not answered and can be asked again at once.
 *
 * Papers and photos that the queue gives out again by itself go on, and so do their holds. This is right only while one API process
 * answers: with two, the one that starts would end what the other is working on. AI_END_UNFINISHED_ON_START=false is for that.
 */
@Injectable()
export class TurnRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TurnRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly chats: AssistantChatsService,
    private readonly allowance: UserAllowanceService,
    private readonly papers: PaperReadingService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (String(this.config.get('AI_END_UNFINISHED_ON_START') ?? 'true') === 'false') return;
    try {
      // What is older than this process was begun by one that is gone.
      await this.endUnfinished(new Date(Date.now() - process.uptime() * 1_000));
    } catch (err) {
      // The start goes on: the holds end by themselves after ten minutes.
      this.logger.error(`Could not end what the last server left open: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Ends the turns begun before `before` that nobody goes on with. */
  async endUnfinished(before: Date): Promise<{ holds: number; questions: number }> {
    return TenantContext.runWithSystemAccess(async () => {
      const pending = await this.pendingBefore(before);
      const goesOn = new Set<string>();
      const left: typeof pending = [];
      for (const question of pending) {
        if (question.paper && (await this.papers.isQueued(question.paper.attempt))) goesOn.add(question.turnId);
        else left.push(question);
      }
      const held = await this.allowance.turnsHeldBefore(before);
      for (const turnId of await this.photosInTheQueue(held)) goesOn.add(turnId);
      const holds = await this.allowance.settleTurns(held.filter((turnId) => !goesOn.has(turnId)), before);

      let questions = 0;
      for (const { companyId, chatId, turnId } of left) {
        const ended = await runJobAsCompany('assistant start', () => companyId, () => this.chats.endUnanswered({ chatId, turnId, text: REPLIES.failure }), this.logger).catch((err: Error) => {
          this.logger.warn(`Could not end an unanswered question: ${err.message}`);
          return false;
        });
        if (ended) questions += 1;
      }
      if (holds || questions) this.logger.log(`Ended what the last server left open: ${questions} question(s), ${holds} hold(s) on the allowance`);
      return { holds, questions };
    });
  }

  /** The questions of the app that still wait, and were last asked within a day before `before`. */
  private async pendingBefore(before: Date) {
    const rows = await this.prisma.message.findMany({
      where: { direction: MessageDirection.IN, outcome: AssistantOutcome.PENDING, turnId: { not: null }, createdAt: { lt: before }, conversation: { deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      take: MOST,
      select: { turnId: true, createdAt: true, payload: true, conversationId: true, conversation: { select: { companyId: true } } },
    });
    return rows.flatMap(({ turnId, createdAt, payload, conversationId, conversation }) => {
      const askedAt = askedAtOf(payload) ?? createdAt;
      if (!turnId || askedAt >= before || before.getTime() - askedAt.getTime() > RECENT_MS) return [];
      return [{ turnId, chatId: conversationId, companyId: conversation.companyId, paper: keptPaper(payload) }];
    });
  }

  /** Of these turns, the ones of photos on WhatsApp: a job of the queue reads them, and runs again. */
  private async photosInTheQueue(turnIds: string[]): Promise<string[]> {
    if (!turnIds.length) return [];
    const rows = await this.prisma.message.findMany({
      where: { turnId: { in: turnIds }, direction: MessageDirection.IN, status: ChatMessageStatus.QUEUED, outcome: null },
      select: { turnId: true },
    });
    return rows.flatMap(({ turnId }) => (turnId ? [turnId] : []));
  }
}
