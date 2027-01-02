import { Inject, Injectable, Optional } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { OutboundReply, QuickReply } from '../../channels/channel-adapter.interface';
import { wording } from '../../assistant/phone-wording';
import { ALLOWANCE_TZ } from './india-time';
import { FreeAnswerLogService } from '../../free-answers/free-answer-log.service';
import { NEAR_PERCENT, UserAllowanceService, type AllowanceView } from './user-allowance.service';

const BUTTONS: [QuickReply, QuickReply] = [
  { id: 'snapshot', title: '📊 Snapshot' },
  { id: 'help', title: '❓ Help' },
];

// Like the notification commands, only a message that is nothing but the question counts ("usage", "my AI limit?",
// "how much AI is left"): an unanchored pattern would answer "what is the usage of this product?" with an allowance.
const TOPIC = String.raw`(?:usage|limits?|quota|allowance|credits?)`;
const USAGE_RULES: RegExp[] = [
  new RegExp(String.raw`^\s*(?:please\s+|pls\s+|kindly\s+)?(?:show\s+|check\s+|tell\s+me\s+|what(?:'?s|\s+is)\s+)?(?:my\s+|the\s+)?(?:ai\s+)?${TOPIC}(?:\s+(?:left|remaining|status|balance))?\s*[?.!]*\s*$`, 'i'),
  new RegExp(String.raw`^\s*how\s+much\s+(?:of\s+)?(?:my\s+)?(?:ai\s+)?(?:${TOPIC}\s+)?(?:is\s+|do\s+i\s+have\s+|have\s+i\s+)?(?:left|remaining|used)(?:\s+(?:of\s+)?(?:my\s+)?(?:ai\s+)?${TOPIC})?\s*[?.!]*\s*$`, 'i'),
  new RegExp(String.raw`^\s*how\s+much\s+(?:of\s+)?(?:my\s+)?(?:ai\s+)?${TOPIC}\s+(?:have\s+i\s+used|do\s+i\s+have\s+left|is\s+left|remains?)\s*[?.!]*\s*$`, 'i'),
];

export function resetDay(view: AllowanceView): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', timeZone: ALLOWANCE_TZ }).format(new Date(view.resetsAt));
}

/**
 * "usage" / "limit" on WhatsApp: how much of the month's AI allowance is used and when it starts again, without an AI
 * call (so it still answers at 100%). One allowance covers the web assistant, the phone app and WhatsApp together. A
 * person is told a share and a date, never money. Also the one-time warning when a turn takes them past 80%
 * (`allowanceWarning`, added by the orchestrator).
 */
@Injectable()
export class UsageCommandService {
  constructor(
    private readonly allowance: UserAllowanceService,
    @Optional() @Inject(FreeAnswerLogService) private readonly freeAnswers: FreeAnswerLogService | null = null,
  ) {}

  detect(text: string): boolean {
    return USAGE_RULES.some((rule) => rule.test(text));
  }

  reply(link: UserChannelLink): Promise<OutboundReply> {
    return this.replyFor(link.userId, link.companyId);
  }

  async replyFor(userId: string, companyId?: string): Promise<OutboundReply> {
    const reply = await this.allowanceReply(userId);
    const free = companyId ? await this.freeAnswers?.countThisMonth(companyId, userId).catch(() => 0) : 0;
    if (!free) return reply;
    return { ...reply, body: `${reply.body}\n\n${free} ${free === 1 ? 'question was' : 'questions were'} answered free this month.` };
  }

  private async allowanceReply(userId: string): Promise<OutboundReply> {
    const view = await this.allowance.view(userId);
    const day = resetDay(view);
    if (view.state === 'reached') {
      return { body: `You have used all of this month's AI allowance. It starts again on ${day}.\n\n${wording().stillWorks}`, buttons: BUTTONS };
    }
    const near = view.state === 'near' ? '\n\nReading photos uses it fastest. Typed questions use very little.' : '';
    return {
      body: `You have used ${view.percentUsed}% of this month's AI allowance. It starts again on ${day}.\n\nThe same allowance covers the web assistant, the phone app and WhatsApp.${near}`,
      buttons: BUTTONS,
    };
  }

}

/**
 * The line to add to a reply when a turn took the person from under 80% to 80% or more, or null. Said once: the next
 * turn starts above 80%. Nothing at 100%, where the reply already says the allowance is used up.
 */
export function allowanceWarning(startedAtPercent: number, after: AllowanceView): string | null {
  if (startedAtPercent >= NEAR_PERCENT || after.state !== 'near') return null;
  return `You have now used ${after.percentUsed}% of this month's AI allowance. It starts again on ${resetDay(after)}. Send "usage" any time to check.`;
}
