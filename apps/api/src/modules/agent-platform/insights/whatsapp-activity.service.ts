import { Injectable } from '@nestjs/common';
import { AgentTaskStatus, ChatMessageStatus, MessageDirection, WhatsAppFlowSessionStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { DRAFT_LABELS, FORM_LABELS, MESSAGE_LABELS, tidyReason, type ActivitySummary, type DraftActivity, type FormActivity, type MessageActivity } from './whatsapp-activity.format';

export const ACTIVITY_DEFAULT_DAYS = 7;
export const ACTIVITY_MAX_DAYS = 90;
const DAY_MS = 86_400_000;
/** Distinct failure reasons listed: the ones that happen most. */
const TOP_REASONS = 10;

/** A period in days, whole, from 1 to 90; anything else is a week. */
export function activityDays(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
  return Number.isInteger(n) && n >= 1 && n <= ACTIVITY_MAX_DAYS ? n : ACTIVITY_DEFAULT_DAYS;
}

/**
 * What the WhatsApp forms, drafts and messages did for one company over a period: counts by kind and outcome, and the reasons
 * things failed. Read-only and counts only (no message text, no names), scoped to the company and to WhatsApp conversations. The
 * grouping is done by the database; nothing is loaded row by row.
 */
@Injectable()
export class WhatsAppActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(companyId: string, days: number = ACTIVITY_DEFAULT_DAYS, now: Date = new Date()): Promise<ActivitySummary> {
    const span = activityDays(days);
    const since = new Date(now.getTime() - span * DAY_MS);
    const viaWhatsApp = { userChannelLink: { channel: 'WHATSAPP' as const } };

    const [sessions, lapsed, tasks, taskFailures, messages, messageFailures] = await Promise.all([
      this.prisma.whatsAppFlowSession.groupBy({ by: ['flowKey', 'status'], where: { companyId, createdAt: { gte: since } }, _count: { _all: true } }),
      // A form nobody answered stays OPEN until a sweep marks it expired: past its time, it is expired.
      this.prisma.whatsAppFlowSession.groupBy({ by: ['flowKey'], where: { companyId, createdAt: { gte: since }, status: WhatsAppFlowSessionStatus.OPEN, expiresAt: { lte: now } }, _count: { _all: true } }),
      this.prisma.agentTask.groupBy({ by: ['type', 'status'], where: { companyId, createdAt: { gte: since }, conversation: viaWhatsApp }, _count: { _all: true } }),
      this.prisma.agentTask.groupBy({ by: ['type', 'failureReason'], where: { companyId, createdAt: { gte: since }, status: AgentTaskStatus.FAILED, conversation: viaWhatsApp }, _count: { _all: true }, orderBy: { _count: { type: 'desc' } }, take: TOP_REASONS }),
      this.prisma.message.groupBy({ by: ['type', 'status'], where: { direction: MessageDirection.OUT, createdAt: { gte: since }, conversation: { companyId, ...viaWhatsApp } }, _count: { _all: true } }),
      this.prisma.message.groupBy({ by: ['type', 'error'], where: { direction: MessageDirection.OUT, status: ChatMessageStatus.FAILED, createdAt: { gte: since }, conversation: { companyId, ...viaWhatsApp } }, _count: { _all: true }, orderBy: { _count: { type: 'desc' } }, take: TOP_REASONS }),
    ]);

    const forms = new Map<string, FormActivity>();
    const form = (key: string): FormActivity => {
      if (!forms.has(key)) forms.set(key, { key, label: FORM_LABELS[key] ?? key, opened: 0, submitted: 0, expired: 0, cancelled: 0, stillOpen: 0 });
      return forms.get(key)!;
    };
    for (const row of sessions) {
      const f = form(row.flowKey);
      const n = row._count._all;
      f.opened += n;
      if (row.status === WhatsAppFlowSessionStatus.SUBMITTED) f.submitted += n;
      else if (row.status === WhatsAppFlowSessionStatus.EXPIRED) f.expired += n;
      else if (row.status === WhatsAppFlowSessionStatus.CANCELLED) f.cancelled += n;
      else f.stillOpen += n;
    }
    for (const row of lapsed) {
      const f = form(row.flowKey);
      f.stillOpen -= row._count._all;
      f.expired += row._count._all;
    }

    const drafts = new Map<string, DraftActivity>();
    for (const row of tasks) {
      if (!drafts.has(row.type)) drafts.set(row.type, { type: row.type, label: DRAFT_LABELS[row.type] ?? row.type, made: 0, approved: 0, failed: 0, cancelled: 0, waiting: 0 });
      const d = drafts.get(row.type)!;
      const n = row._count._all;
      d.made += n;
      if (row.status === AgentTaskStatus.COMPLETED) d.approved += n;
      else if (row.status === AgentTaskStatus.FAILED) d.failed += n;
      else if (row.status === AgentTaskStatus.CANCELLED) d.cancelled += n;
      else d.waiting += n;
    }

    const sent = new Map<string, MessageActivity>();
    for (const row of messages) {
      if (!sent.has(row.type)) sent.set(row.type, { type: row.type, label: MESSAGE_LABELS[row.type] ?? row.type, sent: 0, failed: 0 });
      const m = sent.get(row.type)!;
      if (row.status === ChatMessageStatus.FAILED) m.failed += row._count._all;
      else m.sent += row._count._all;
    }

    const byMost = <T extends { count: number }>(a: T, b: T) => b.count - a.count;
    return {
      days: span,
      since: since.toISOString(),
      forms: [...forms.values()].sort((a, b) => b.opened - a.opened),
      drafts: [...drafts.values()].sort((a, b) => b.made - a.made),
      failedDrafts: taskFailures.map((r) => ({ type: r.type, label: DRAFT_LABELS[r.type] ?? r.type, reason: tidyReason(r.failureReason), count: r._count._all })).sort(byMost),
      messages: [...sent.values()].sort((a, b) => b.sent + b.failed - (a.sent + a.failed)),
      failedMessages: messageFailures.map((r) => ({ type: r.type, label: MESSAGE_LABELS[r.type] ?? r.type, error: tidyReason(r.error), count: r._count._all })).sort(byMost),
    };
  }
}
