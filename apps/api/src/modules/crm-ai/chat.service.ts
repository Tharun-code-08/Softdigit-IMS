import { Injectable, Logger } from '@nestjs/common';
import { CrmStatusKind } from '@prisma/client';
import { isCompanySuspended } from '../../common/auth/company-suspension';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { DEFAULT_TIME_ZONE, calendarDateIn, toDateOnly } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { allowanceDayStart } from '../agent-platform/ai/usage/india-time';
import { ChatDeskService } from '../crm/inbox/chat-desk.service';
import { windowOpen } from '../crm/inbox/wa-payload';
import { openQuestions } from '../crm/leads/lead-status';
import { answersOf } from '../crm/leads/lead-store';
import type { CrmSetup } from '../crm/setup/crm-setup.schema';
import { CrmSetupService } from '../crm/setup/crm-setup.service';
import { LINES, chatPrompt, handoverOf, languageOf, noteOf, parseChatReply, quoted, unsafeReply, type Why } from './chat';
import { CrmModelService } from './model.service';

const PER_TURN = 20;
/** Calls for one lead's chat in a day: a person who writes without end goes to staff. */
const CHAT_A_DAY = 30;
const HOUR = 3_600_000;
const OVER: CrmStatusKind[] = [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED];
/** How the three answers kept on the lead itself are asked, when the shop wrote no wording of its own. */
const PLAIN: Record<string, string> = { need: 'What are you looking for?', budget: 'What budget do you have in mind?', needed_by: 'When do you need it? (as a date YYYY-MM-DD)' };
const WRITTEN = ['text', 'button', 'interactive'];

type Chat = NonNullable<Awaited<ReturnType<ChatDeskService['open']>>>;
type Lead = NonNullable<Chat['lead']>;

/** The answers of a lead as staff read them. */
function known(setup: CrmSetup, lead: Lead): [string, string][] {
  const values: Record<string, unknown> = { ...(lead.answers as object), need: lead.need, budget: lead.budget?.toString(), needed_by: lead.neededBy?.toISOString().slice(0, 10) };
  return setup.questions.map(({ key, label }) => [label, String(values[key] ?? '')]);
}

/**
 * The AI's turn in a chat (#1093). The model only words the next message and repeats what it was told; code chooses
 * what may be asked, what may be said and when a person takes over.
 */
@Injectable()
export class CrmChatService {
  private readonly logger = new Logger(CrmChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly desk: ChatDeskService,
    private readonly models: CrmModelService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    for (const companyId of await this.desk.companies(now)) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        for (const id of await this.desk.due(companyId, now, PER_TURN)) {
          const held = await this.desk.claim(id, now);
          if (held) await this.turn(companyId, id, held, now).catch((error: unknown) => this.logger.warn(`Chat ${id} was not answered: ${error instanceof Error ? error.message : String(error)}`));
        }
      });
    }
  }

  private async turn(companyId: string, id: string, held: Date, now: Date): Promise<void> {
    const { document: setup } = await this.setups.live(companyId);
    const chat = await this.desk.open(id);
    const off = !setup.features.aiChat || !setup.features.inbox || !(await this.modules.isEnabled(companyId, null, 'crm')) || (await isCompanySuspended(this.prisma, companyId));
    if (off || !chat?.lead || !chat.shop || chat.endedAt || chat.state === 'RESOLVED' || OVER.includes(chat.lead.statusKind) || (await this.desk.staffActed(chat))) return this.desk.off(id);
    const { lead, conversation } = chat;

    const talk = chat.messages.filter((one) => one.direction !== 'NOTE' && one.status !== 'FAILED');
    const last = talk.at(-1);
    const pass = async (why: Why) => this.desk.handOver(id, noteOf(why, known(setup, (await this.desk.open(id))!.lead!)));
    if (!last) return this.first(setup, chat, held, now, pass);
    if (last.direction === 'OUT') {
      // Given back to the AI, the time without an answer starts again.
      const until = new Date(Math.max(last.createdAt.getTime(), chat.aiSince?.getTime() ?? 0) + setup.ai.quietHours * HOUR);
      return until <= now ? pass('QUIET') : this.desk.wait(id, held, until);
    }
    if (!windowOpen(conversation.lastInboundAt, now)) return pass('WINDOW');
    if (await this.desk.stopped(chat)) return this.desk.off(id);
    const account = await this.desk.account(chat);
    if (!account) return pass('FAILED');

    const theirs = talk.filter((one) => one.direction === 'IN');
    const unanswered = talk.slice(talk.map((one) => one.direction).lastIndexOf('OUT') + 1);
    const lines = LINES[languageOf(last.body || theirs.map((one) => one.body).join(' '))];
    // The first message to a form lead does not say who is writing.
    const intro = talk.some((one) => one.byAi && one.kind === 'text') ? null : lines.intro(chat.shop.shopName);
    const say = (parts: (string | null | false)[]) => this.desk.sendText(id, account, conversation.address, parts.filter(Boolean).join(' '), last);
    const leave = async (why: Why) => {
      const sent = await say([intro, lines.handover]);
      if (sent === 'OVERTAKEN') return;
      // First what a sent message does, then the handover: that sets the chat waiting again.
      if (sent === 'SENT') await this.desk.answered(setup, id, lead.id);
      await pass(why);
    };
    // A voice note or a file is for a person: the AI reads neither.
    if (unanswered.some((one) => !WRITTEN.includes(one.kind))) return leave('FILE');

    if ((await this.prisma.crmAiRun.count({ where: { companyId, leadId: lead.id, kind: 'CHAT', createdAt: { gte: allowanceDayStart(now) } } })) >= CHAT_A_DAY) return leave('LIMIT');
    const model = (await this.models.hasRoom(companyId, setup.ai.monthlyRuns, now)) ? await this.models.ready(companyId) : null;
    if (!model) return pass('FAILED');

    const unfilled = openQuestions(setup, answersOf(lead)).filter((one) => !one.answered && !chat.aiFilled.includes(one.key));
    const asked = setup.questions.filter((one) => unfilled.some((open) => open.key === one.key) && (one.needed || one.ask));
    const today = toDateOnly(calendarDateIn(now, (await companyTimeZone(this.prisma, companyId)) ?? DEFAULT_TIME_ZONE)).toISOString().slice(0, 10);
    const prompt = chatPrompt({
      shopName: chat.shop.shopName,
      about: setup.ai.about,
      today,
      ask: asked.map((one) => one.ask || PLAIN[one.key] || `${one.label}?`),
      open: unfilled.map(({ key, label }) => ({ key, label })),
      messages: talk.filter((one) => one.body).map((one) => ({ from: one.direction === 'IN' ? 'person' : 'us', text: one.body })),
    });
    const { answer } = await this.models.ask({ companyId, shopId: chat.shopId, leadId: lead.id, kind: 'CHAT', model, ...prompt, maxTokens: 500, attempts: 2, parse: parseChatReply });
    if (!answer) return pass('FAILED');

    const said = theirs.map((one) => one.body);
    const filled = await this.desk.fill(setup, id, lead.id, quoted(answer.answers, said, unfilled.map((one) => one.key)));
    const still = asked.filter((one) => !filled.includes(one.key)).length;
    const ours = [setup.ai.about, chat.shop.shopName, ...setup.questions.flatMap((one) => [one.label, one.ask ?? ''])];
    const why = handoverOf({ signals: answer, file: false, unsafe: still > 0 && unsafeReply(answer.reply, [...said, ...ours]) !== null, asked: chat.aiAsked, askLimit: setup.ai.askLimit, open: still });
    if (why) {
      const sent = await say([intro, answer.askedPrice && lines.price, lines.handover]);
      if (sent === 'OVERTAKEN') return;
      if (sent === 'SENT') await this.desk.answered(setup, id, lead.id);
      return pass(why);
    }
    const sent = await say([intro, answer.askedPrice && lines.price, answer.reply]);
    if (sent === 'OVERTAKEN') return;
    if (sent !== 'SENT') return pass(sent === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED');
    await this.desk.answered(setup, id, lead.id);
    await this.desk.wait(id, held, new Date(now.getTime() + setup.ai.quietHours * HOUR), true);
  }

  private async first(setup: CrmSetup, chat: Chat, held: Date, now: Date, pass: (why: Why) => Promise<void>): Promise<void> {
    const sent = await this.desk.sendFirst(setup, chat, now).catch(() => 'FAILED' as const);
    if (sent === 'OVERTAKEN') return;
    if (sent === 'NOT_ALLOWED') return this.desk.off(chat.id);
    if (sent !== 'SENT') return pass(sent === 'UNKNOWN' ? 'UNKNOWN' : 'FIRST');
    await this.desk.answered(setup, chat.id, chat.lead!.id);
    await this.desk.wait(chat.id, held, new Date(now.getTime() + setup.ai.quietHours * HOUR));
  }
}
