import { Injectable, OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { InvoiceWriteToolsService } from '../ai/tools/write/invoice-write-tools.service';
import { businessToday } from '../ai/tools/business-date';
import type { AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { approvalReply, FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkInvoiceAnswer, type InvoiceOffer, type InvoicePrefill } from './invoice-answer';
import { InvoiceFormService } from './invoice-form.service';
import { INVOICE_FLOW } from './invoice.flow';

/**
 * Takes a finished "New invoice" form and makes the invoice draft. The customer is read again from the database by id, as an active
 * customer of a shop this person may act in, and the invoice is raised in that customer's warehouse. The draft is the assistant's own
 * invoice draft, which says that approving issues the invoice (and may email the customer). Nothing is issued until Approve.
 */
@Injectable()
export class InvoiceAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = INVOICE_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoiceWriteToolsService,
    private readonly form: InvoiceFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not create invoices.' };
    const offered = (session.context ?? null) as InvoiceOffer | null;
    const checked = checkInvoiceAnswer(answer, offered, businessToday());
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);
    const { value } = checked;

    const customer = await this.prisma.customer.findFirst({
      where: { id: value.customerId, isActive: true, shopId: { in: accessibleShopIds(user) }, shop: { companyId: user.companyId!, isActive: true } },
      select: { id: true, shopId: true },
    });
    if (!customer) return this.again(link, user, conversation.id, ['That customer is not available. Choose another.'], this.keep(answer));

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId ?? undefined, conversationId: conversation.id, linkId: link.id });
    try {
      const out = (await this.invoices.draftInvoiceFromForm(ctx, {
        customer_id: customer.id,
        shop_id: customer.shopId,
        total_value: value.total,
        ...(value.dueDate ? { due_date: value.dueDate } : {}),
        ...(value.remarks ? { remarks: value.remarks } : {}),
      })) as { task_number?: number; summary?: string; clarify?: string };
      if (out.clarify) return { body: out.clarify };
      if (typeof out.task_number !== 'number' || !out.summary) return { body: '⚠️ Sorry, I could not prepare that invoice. Please try again from the menu.' };
      return approvalReply(out.task_number, out.summary);
    } catch (err) {
      // A refusal the person can act on (a date, an amount) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /must be|cannot be|may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that invoice. ${err.message}` };
      throw err;
    }
  }

  /** What was typed and was fine, to open the form again with. */
  private keep(answer: Record<string, unknown>): InvoicePrefill {
    const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return { ...(s(answer.total) ? { total: s(answer.total).slice(0, 20) } : {}), ...(s(answer.due_date) ? { dueDate: s(answer.due_date).slice(0, 10) } : {}), ...(s(answer.remarks) ? { remarks: s(answer.remarks).slice(0, 200) } : {}) };
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: InvoicePrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Invoices, then Invoice a customer.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
