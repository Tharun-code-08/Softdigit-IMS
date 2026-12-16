import { Injectable, OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { StockTransferWriteToolsService } from '../ai/tools/write/stock-transfer-write-tools.service';
import type { AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { clarifyLine } from './clarify';
import { approvalReply, FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkStockTransferAnswer, type StockTransferOffer, type StockTransferPrefill } from './stock-transfer-answer';
import { StockTransferFormService } from './stock-transfer-form.service';
import { STOCK_TRANSFER_FLOW } from './stock-transfer.flow';
import { findWarehouse } from './warehouses';

/**
 * Takes a finished "Stock transfer" form and makes the transfer draft. Both warehouses must be ones this person may act in (read again
 * now, active, in their company). The draft is the assistant's own: products matched strictly against the source warehouse, so an
 * unclear name is said and the form opens again with the items as typed. Nothing is created until Approve, and the stock moves only
 * when the transfer is posted, which is its own approval.
 */
@Injectable()
export class StockTransferAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = STOCK_TRANSFER_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transfers: StockTransferWriteToolsService,
    private readonly form: StockTransferFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not create stock transfers.' };
    const offered = (session.context ?? null) as StockTransferOffer | null;
    const checked = checkStockTransferAnswer(answer, offered);
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);
    const { value } = checked;
    const keep: StockTransferPrefill = { fromId: value.fromId, toId: value.toId, items: value.itemsText, ...(value.notes ? { notes: value.notes } : {}) };

    const [from, to] = await Promise.all([findWarehouse(this.prisma, user, value.fromId), findWarehouse(this.prisma, user, value.toId)]);
    if (!from || !to) return this.again(link, user, conversation.id, ['One of those warehouses is not available to you. Choose again.'], { ...keep, ...(from ? {} : { fromId: undefined }), ...(to ? {} : { toId: undefined }) });

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId ?? undefined, conversationId: conversation.id, linkId: link.id });
    try {
      const out = (await this.transfers.draftTransferFromForm(ctx, {
        from_shop_id: from.id,
        to_shop_id: to.id,
        ...(value.notes ? { notes: value.notes } : {}),
        items: value.lines.map((l) => ({ product_query: l.name, quantity: l.quantity, ...(l.unit ? { uom: l.unit } : {}) })),
      })) as { task_number?: number; summary?: string; clarify?: string; candidates?: unknown[] };
      if (out.clarify) return this.again(link, user, conversation.id, [clarifyLine({ clarify: out.clarify, candidates: out.candidates })], keep);
      if (typeof out.task_number !== 'number' || !out.summary) return { body: '⚠️ Sorry, I could not prepare that transfer. Please try again from the menu.' };
      const more = value.truncated ? '\n\nOnly the first 200 lines were read. Send the rest as another transfer.' : '';
      return approvalReply(out.task_number, `${out.summary}${more}`);
    } catch (err) {
      if (err instanceof Error && /must be|cannot be|may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that transfer. ${err.message}` };
      throw err;
    }
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: StockTransferPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Inventory, then Transfer stock.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
