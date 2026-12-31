import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AssistantFeedbackReason, AssistantFeedbackValue, AssistantMessageKind, AssistantOutcome, MessageDirection, Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { AnswerCacheService } from '../free-answers/answer-cache.service';
import { ALLOWANCE_TZ } from '../ai/usage/user-allowance.service';
import { InAppDraftsService } from './in-app-drafts.service';

export const FEEDBACK_VALUES = ['up', 'down'] as const;
/** `harmful` reports an answer as harmful or offensive. */
export const FEEDBACK_REASONS = ['wrong_numbers', 'didnt_answer', 'too_long', 'other', 'harmful'] as const;
export type FeedbackValue = (typeof FEEDBACK_VALUES)[number];
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
/** A reply's feedback as the app sees it. */
export type FeedbackView = { value: FeedbackValue; reason: FeedbackReason | null };

/** Platform totals: counts only. No company, person, chat or text. */
export type FeedbackSummary = {
  from: string;
  to: string;
  totals: { up: number; down: number };
  daily: Array<{ date: string; up: number; down: number }>;
  reasons: Array<{ reason: FeedbackReason; count: number }>;
  byModel: Array<{ model: string; up: number; down: number }>;
  byPrompt: Array<{ promptVersion: string; up: number; down: number }>;
};

/** The longest range the summary covers, and the default. */
export const FEEDBACK_MAX_DAYS = 180;
export const FEEDBACK_DEFAULT_DAYS = 30;

export function toFeedbackView(row: { value: AssistantFeedbackValue; reason: AssistantFeedbackReason | null } | null | undefined): FeedbackView | null {
  if (!row) return null;
  return { value: row.value.toLowerCase() as FeedbackValue, reason: (row.reason?.toLowerCase() as FeedbackReason | undefined) ?? null };
}

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
/** Today's date in India time (YYYY-MM-DD), the zone the summary's days are counted in. */
const istDate = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
/** Midnight India time at the start of a YYYY-MM-DD date, as an instant. */
const istMidnight = (date: string) => new Date(Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS);

/**
 * Thumbs up or down on assistant replies (Assistant v2, phase 4).
 *
 * A person rates only their own replies: an assistant reply in one of their chats, in their current company, that was
 * answered in full. Anything else is "not found", as for chats. The reason is one of a fixed list; nothing typed is
 * kept. Platform admins see totals only.
 */
@Injectable()
export class AssistantFeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: InAppDraftsService,
    @Optional() @Inject(AnswerCacheService) private readonly cache: AnswerCacheService | null = null,
  ) {}

  /** Sets, changes or (with value null) removes the person's feedback on a reply. */
  async set(user: RequestUser, messageId: string, value: FeedbackValue | null, reason?: FeedbackReason | null): Promise<FeedbackView | null> {
    if (value !== 'down' && reason) {
      throw new BadRequestException({ code: 'FEEDBACK_REASON_NEEDS_DOWN', message: 'A reason goes with a thumbs down only.' });
    }
    const companyId = user.companyId;
    if (!companyId) throw notFound();
    const linkId = await this.drafts.linkFor(user);
    const message = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        direction: MessageDirection.OUT,
        kind: AssistantMessageKind.TEXT,
        outcome: AssistantOutcome.COMPLETE,
        conversation: { userChannelLinkId: linkId, companyId, deletedAt: null, title: { not: null } },
      },
      select: { id: true, turnId: true, payload: true },
    });
    if (!message) throw notFound();
    // A stored answer: the vote also counts for or against the entry it came from.
    const stored = (message.payload as { cacheEntryId?: unknown } | null)?.cacheEntryId;
    const voted = async () => {
      if (typeof stored === 'string') await this.cache?.vote(stored);
    };

    if (value === null) {
      await this.prisma.assistantFeedback.deleteMany({ where: { messageId: message.id } });
      await voted();
      return null;
    }
    const data = {
      value: value === 'up' ? AssistantFeedbackValue.UP : AssistantFeedbackValue.DOWN,
      reason: reason ? (reason.toUpperCase() as AssistantFeedbackReason) : null,
    };
    // The model that wrote the reply and its prompt version: the last call of the turn (a backup's, when one took over).
    const source = message.turnId
      ? await this.prisma.aiUsageLog.findFirst({
          where: { turnId: message.turnId, companyId },
          orderBy: [{ attempt: 'desc' }, { round: 'desc' }, { createdAt: 'desc' }],
          select: { model: true, promptVersion: true },
        })
      : null;
    const create = { ...data, companyId, messageId: message.id, userId: user.id, model: source?.model.slice(0, 64) ?? null, promptVersion: source?.promptVersion ?? null };
    let saved: { value: AssistantFeedbackValue; reason: AssistantFeedbackReason | null };
    try {
      saved = await this.prisma.assistantFeedback.upsert({ where: { messageId: message.id }, create, update: data, select: { value: true, reason: true } });
    } catch (err) {
      // Two taps at once can both try to create the row: the loser updates it.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      saved = await this.prisma.assistantFeedback.update({ where: { messageId: message.id }, data, select: { value: true, reason: true } });
    }
    await voted();
    return toFeedbackView(saved);
  }

  /**
   * Totals across the platform between two dates (India time, both included). Read with system access: it spans every
   * company, and returns nothing that names one.
   */
  async summary(range: { from?: string; to?: string } = {}, now = new Date()): Promise<FeedbackSummary> {
    const to = range.to ?? istDate(now);
    const from = range.from ?? istDate(new Date(istMidnight(to).getTime() - (FEEDBACK_DEFAULT_DAYS - 1) * DAY_MS));
    const start = istMidnight(from);
    const end = new Date(istMidnight(to).getTime() + DAY_MS);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
      throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Choose a start date on or before the end date.' });
    }
    if (end.getTime() - start.getTime() > FEEDBACK_MAX_DAYS * DAY_MS) {
      throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: `Choose at most ${FEEDBACK_MAX_DAYS} days.` });
    }
    const where = { createdAt: { gte: start, lt: end } };

    return TenantContext.runWithSystemAccess(async () => {
      const [byValue, byReason, byModel, byPrompt, daily] = await Promise.all([
        this.prisma.assistantFeedback.groupBy({ by: ['value'], where, _count: { _all: true } }),
        this.prisma.assistantFeedback.groupBy({ by: ['reason'], where: { ...where, value: AssistantFeedbackValue.DOWN }, _count: { _all: true } }),
        this.prisma.assistantFeedback.groupBy({ by: ['model', 'value'], where, _count: { _all: true } }),
        this.prisma.assistantFeedback.groupBy({ by: ['promptVersion', 'value'], where, _count: { _all: true } }),
        this.prisma.$queryRaw<Array<{ day: string; value: AssistantFeedbackValue; count: bigint }>>`
          SELECT to_char(created_at AT TIME ZONE ${ALLOWANCE_TZ}, 'YYYY-MM-DD') AS day, value, COUNT(*) AS count
          FROM assistant_feedback
          WHERE created_at >= ${start} AND created_at < ${end}
          GROUP BY 1, 2
          ORDER BY 1`,
      ]);
      const count = (rows: Array<{ value: AssistantFeedbackValue; _count: { _all: number } }>, v: AssistantFeedbackValue) =>
        rows.filter((r) => r.value === v).reduce((sum, r) => sum + r._count._all, 0);
      /** Up and down per key (model or prompt version), most rated first. */
      const split = <K extends string>(rows: Array<{ value: AssistantFeedbackValue; _count: { _all: number } } & Record<K, string | null>>, key: K) => {
        const totals = new Map<string, { up: number; down: number }>();
        for (const row of rows) {
          const name = row[key] ?? 'unknown';
          const entry = totals.get(name) ?? { up: 0, down: 0 };
          if (row.value === AssistantFeedbackValue.UP) entry.up += row._count._all;
          else entry.down += row._count._all;
          totals.set(name, entry);
        }
        return [...totals.entries()].sort((a, b) => b[1].up + b[1].down - (a[1].up + a[1].down) || a[0].localeCompare(b[0]));
      };
      const days = new Map<string, { up: number; down: number }>();
      for (let at = start.getTime(); at < end.getTime(); at += DAY_MS) days.set(istDate(new Date(at)), { up: 0, down: 0 });
      for (const row of daily) {
        const entry = days.get(row.day);
        if (entry) entry[row.value === AssistantFeedbackValue.UP ? 'up' : 'down'] += Number(row.count);
      }
      return {
        from,
        to,
        totals: { up: count(byValue, AssistantFeedbackValue.UP), down: count(byValue, AssistantFeedbackValue.DOWN) },
        daily: [...days.entries()].map(([date, v]) => ({ date, ...v })),
        reasons: FEEDBACK_REASONS.map((reason) => ({
          reason,
          count: byReason.filter((r) => r.reason === reason.toUpperCase()).reduce((sum, r) => sum + r._count._all, 0),
        })),
        byModel: split(byModel, 'model').map(([model, v]) => ({ model, ...v })),
        byPrompt: split(byPrompt, 'promptVersion').map(([promptVersion, v]) => ({ promptVersion, ...v })),
      };
    });
  }
}

const notFound = () => new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'That reply was not found.' });
