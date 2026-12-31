import { HttpException, Injectable } from '@nestjs/common';
import { CrmAiState, type CrmPeriod, type Prisma } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { addEvent, applyFact, lockLead, qualifyIfReady } from '../leads/lead-store';
import { BUILTIN_QUESTIONS, type CrmSetup } from '../setup/crm-setup.schema';
import { ArrivalService } from './arrival.service';
import { OVER, staffSince } from './chat-state';

/** While a chat is being answered nobody else takes it; after a crash it comes up again. */
const HELD_MS = 10 * 60_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** An amount as a person or a model writes it: "40,000", "Rs 40000". Anything vaguer is left to staff. */
function amountOf(text: string): number | null {
  const bare = text.replace(/₹|\brs\.?|\binr\b|[,\s]/gi, '');
  return /^\d{1,12}(\.\d{1,2})?$/.test(bare) ? Number(bare) : null;
}

/**
 * The chats the AI answers (#1093), as far as the CRM's own records go. What is said is decided elsewhere; here it
 * is written down, sent once, and passed on to a person.
 */
@Injectable()
export class ChatDeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly permissions: ContactPermissionService,
    private readonly arrivals: ArrivalService,
  ) {}

  /** Companies with a chat to look at. */
  async companies(now: Date): Promise<string[]> {
    const rows = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmPeriod.groupBy({ by: ['companyId'], where: { aiState: CrmAiState.ON, aiDueAt: { lte: now } } }));
    return rows.map((row) => row.companyId);
  }

  async due(companyId: string, now: Date, take: number): Promise<string[]> {
    const rows = await this.prisma.crmPeriod.findMany({ where: { companyId, aiState: CrmAiState.ON, aiDueAt: { lte: now } }, orderBy: { aiDueAt: 'asc' }, take, select: { id: true } });
    return rows.map((row) => row.id);
  }

  /** The chat for this turn alone, or null when somebody else has it. */
  async claim(id: string, now: Date): Promise<Date | null> {
    const held = new Date(now.getTime() + HELD_MS);
    const mine = await this.prisma.crmPeriod.updateMany({ where: { id, aiState: CrmAiState.ON, aiDueAt: { lte: now } }, data: { aiDueAt: held } });
    return mine.count === 0 ? null : held;
  }

  open(id: string) {
    return this.prisma.crmPeriod.findUnique({
      where: { id },
      include: { conversation: true, lead: true, shop: { select: { shopName: true } }, messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
  }

  staffActed(period: CrmPeriod): Promise<boolean> {
    return staffSince(this.prisma, period, period.aiSince ?? period.startedAt);
  }

  /** Whether this person said that they want no more messages. */
  async stopped(period: CrmPeriod & { conversation: { personId: string; lastInboundAt: Date | null } }): Promise<boolean> {
    const [answer] = await this.permissions.mayContact(period.companyId, period.shopId, period.conversation.personId, [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }], period.conversation.lastInboundAt);
    return answer.state === 'NO';
  }

  /** The company's own number the chat came in on, or null when it is not connected any more. */
  async account(period: { companyId: string; conversation: { channel: string; account: string } }) {
    if (period.conversation.channel !== 'WHATSAPP') return null;
    const account = await this.business.senderAccount(period.conversation.account);
    return account && account.ownerCompanyId === period.companyId ? account : null;
  }

  async off(id: string): Promise<void> {
    await this.prisma.crmPeriod.updateMany({ where: { id, aiState: CrmAiState.ON }, data: { aiState: CrmAiState.OFF, aiDueAt: null } });
  }

  /** Look again at `until`, unless a message came in meanwhile and set an earlier time. */
  async wait(id: string, held: Date, until: Date, asked = false): Promise<void> {
    await this.prisma.crmPeriod.updateMany({ where: { id, aiDueAt: held }, data: { aiDueAt: until } });
    if (asked) await this.prisma.crmPeriod.update({ where: { id }, data: { aiAsked: { increment: 1 } } });
  }

  /**
   * One message of the AI, once per message of the person, and only when nothing happened since it was written:
   * no newer message, no staff, still switched on. A send that got no answer is never tried again.
   */
  async send(periodId: string, account: { phoneNumberId: string; accessToken: () => string }, to: string, text: string, answering: { id: string; createdAt: Date }): Promise<'SENT' | 'OVERTAKEN' | 'FAILED'> {
    const message = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
      const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
      if (period.aiState !== CrmAiState.ON || (await staffSince(tx, period, period.aiSince ?? period.startedAt))) return null;
      if ((await tx.crmMessage.count({ where: { periodId, direction: 'IN', createdAt: { gt: answering.createdAt } } })) > 0) return null;
      const clientKey = `ai:${answering.id}`;
      if ((await tx.crmMessage.count({ where: { companyId: period.companyId, clientKey } })) > 0) return null;
      return tx.crmMessage.create({ data: { companyId: period.companyId, conversationId: period.conversationId, periodId, direction: 'OUT', status: 'SENDING', clientKey, kind: 'text', body: text, byAi: true, at: new Date() } });
    });
    if (!message) return 'OVERTAKEN';
    let result: { status: 'SENT' | 'FAILED' | 'UNKNOWN'; externalId?: string | null; error?: string };
    try {
      result = { status: 'SENT', externalId: await this.graph.sendText(account.phoneNumberId, account.accessToken(), to.replace(/\D/g, ''), text) };
    } catch (error) {
      // No answer is not a refusal: the message may be on its way.
      const refused = (error instanceof MetaGraphError && error.status < 500) || (error instanceof HttpException && error.getStatus() < 500);
      result = refused ? { status: 'FAILED', error: (error as Error).message.slice(0, 300) } : { status: 'UNKNOWN', error: 'WhatsApp did not answer: it may or may not have gone' };
    }
    await this.prisma.crmMessage.update({ where: { id: message.id }, data: result });
    if (result.status === 'FAILED') return 'FAILED';
    return 'SENT';
  }

  /** What follows a message that went: nobody waits for the first answer any more, and the lead was tried. */
  async answered(setup: CrmSetup, periodId: string, leadId: string): Promise<void> {
    await this.prisma.crmPeriod.update({ where: { id: periodId }, data: { waitingSince: null, lastMessageAt: new Date() } });
    await this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, leadId);
      if (lead && !OVER.includes(lead.statusKind)) await applyFact(tx, setup, lead, 'tried', null);
    });
  }

  /**
   * Writes what the person said into the lead's empty places, and names the questions it filled. It is a change like
   * any other: staff can take it out again, and it is not filled in a second time.
   */
  async fill(setup: CrmSetup, periodId: string, leadId: string, answers: Record<string, string>): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, leadId);
      if (!lead || OVER.includes(lead.statusKind)) return [];
      const data: Prisma.CrmLeadUncheckedUpdateInput = {};
      const own = { ...(lead.answers as Record<string, unknown>) };
      const filled: string[] = [];
      for (const [key, value] of Object.entries(answers)) {
        if (key === 'need') {
          if (lead.need.trim()) continue;
          data.need = value;
        } else if (key === 'budget') {
          const amount = amountOf(value);
          if (lead.budget !== null || amount === null) continue;
          data.budget = amount;
        } else if (key === 'needed_by') {
          if (lead.neededBy || !DAY.test(value) || Number.isNaN(Date.parse(value))) continue;
          data.neededBy = new Date(value);
        } else {
          if ((BUILTIN_QUESTIONS as readonly string[]).includes(key) || !setup.questions.some((one) => one.key === key) || own[key]) continue;
          own[key] = value;
          data.answers = own as Prisma.InputJsonValue;
        }
        filled.push(key);
      }
      if (filled.length === 0) return [];
      const changed = await tx.crmLead.update({ where: { id: leadId }, data });
      await addEvent(tx, lead, 'CHANGED', null, { data: { fields: filled.map((key) => (key === 'needed_by' ? 'neededBy' : key)).join(', ') } });
      await tx.crmPeriod.update({ where: { id: periodId }, data: { aiFilled: { push: filled } } });
      await qualifyIfReady(tx, setup, changed, null);
      return filled;
    });
  }

  /** A person goes on: the chat waits again, and whoever holds it is told. */
  async handOver(periodId: string, note: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
      const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
      if (period.aiState !== CrmAiState.ON) return;
      await tx.crmPeriod.update({ where: { id: periodId }, data: { aiState: CrmAiState.HANDED, aiNote: note.slice(0, 1000), aiDueAt: null, waitingSince: period.waitingSince ?? new Date() } });
      await this.arrivals.tell(tx, period.companyId, periodId, true);
    });
  }
}
