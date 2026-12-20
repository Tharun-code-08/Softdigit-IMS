import { Injectable, Logger } from '@nestjs/common';
import { ChatFeedback, ChatMessageStatus, MessageDirection } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { UsageLimitService } from './usage/usage-limit.service';

export type RatingKind = 'up' | 'down';

const FEEDBACK_BY_TEXT: Record<string, ChatFeedback> = {
  '👍': ChatFeedback.UP,
  '👎': ChatFeedback.DOWN,
};

const RATE_HINT = '_Reply 👍/👎 to rate this answer._';

export function ratingHint(): string {
  return RATE_HINT;
}

/**
 * A rating is a bare emoji ("👍") or an emoji/gratitude-led short message
 * ("👎 wrong product", "thanks!"). Anything that asks a question ("👍 or 👎?")
 * is not a rating. Note: detection runs before the intent tier but AFTER the
 * approval flow — while a draft is pending, 👍 means "approve" (PR-3).
 */
export function parseFeedback(text: string): ChatFeedback | null {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return null;
  if (FEEDBACK_BY_TEXT[trimmed]) return FEEDBACK_BY_TEXT[trimmed];

  const stripped = trimmed.replace(/^[*\s]+/, '');
  const isQuestion = stripped.includes('?');
  if (!isQuestion) {
    if (/^[👍✅]/u.test(stripped)) return ChatFeedback.UP;
    if (/^👎/u.test(stripped)) return ChatFeedback.DOWN;
    if (/^(?:thanks?|thank\s+you|ty)\b/i.test(stripped)) return ChatFeedback.UP;
  }
  return null;
}

/**
 * Quality feedback loop (PR-4). The user rates the previous AI answer with
 * 👍/👎; the rating lands on the outbound Message row and is rolled up to the
 * usage log of the turn that produced the answer, feeding the eval dataset.
 *
 * Rating is detected BEFORE the intent tier and never while a draft is
 * pending: a bare 👍 during approval is an approval, not feedback
 * (explicit approval wins over implicit rating — PR-3 contract).
 */
@Injectable()
export class FeedbackService {
  private readonly logger = new Logger(FeedbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageLimitService,
    private readonly metrics: MetricsService,
  ) {}

  async rate(conversationId: string, inputText: string): Promise<{ body: string }> {
    const rating = parseFeedback(inputText);
    if (!rating) return { body: 'Use 👍 or 👎 to rate my previous answer.' };

    const rated = await this.prisma.message.findFirst({
      where: {
        conversationId,
        direction: MessageDirection.OUT,
        status: { in: [ChatMessageStatus.SENT, ChatMessageStatus.DELIVERED, ChatMessageStatus.READ] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, feedback: true },
    });
    if (!rated) {
      return { body: 'Nothing to rate yet — ask me a question first!' };
    }

    try {
      await this.prisma.message.update({
        where: { id: rated.id },
        data: { feedback: rating },
      });
      await this.usage.recordFeedback(conversationId, rating === ChatFeedback.UP ? 'up' : 'down');
      this.metrics.aiReplyFeedback
        .labels({ rating: rating === ChatFeedback.UP ? 'up' : 'down' })
        .inc();
    } catch (err) {
      // Feedback must never break the conversation.
      this.logger.warn(`Feedback not recorded for message ${rated.id}: ${(err as Error).message}`);
      return { body: '🙏 Could not record your rating right now — please try again later.' };
    }
    return {
      body:
        rating === ChatFeedback.UP
          ? '🙏 Thank you — noted!'
          : '🙏 Noted for review. Try rephrasing your question meanwhile.',
    };
  }
}
