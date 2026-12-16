import { Injectable, OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { InventoryWriteToolsService } from '../ai/tools/write/inventory-write-tools.service';
import type { AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { clarifyLine } from './clarify';
import { approvalReply, FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkWriteOffAnswer, type WriteOffOffer, type WriteOffPrefill } from './write-off-answer';
import { WriteOffFormService } from './write-off-form.service';
import { WRITE_OFF_FLOW } from './write-off.flow';
import { findWarehouse } from './warehouses';

/**
 * Takes a finished "Write off stock" form and makes the write-off draft: the warehouse is read again now (one this person may act
 * in), the product is matched strictly by the assistant's own write-off draft (an unclear name is said and the form opens again with
 * the rest kept). Nothing changes until Approve, and approving posts it: the draft says so.
 */
@Injectable()
export class WriteOffAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = WRITE_OFF_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryWriteToolsService,
    private readonly form: WriteOffFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission is checked now, not when the form was sent.
    if (!this.form.mayCreate(user)) return { body: '⛔ Your account may not write off stock.' };
    const offered = (session.context ?? null) as WriteOffOffer | null;
    const checked = checkWriteOffAnswer(answer, offered);
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);
    const { value } = checked;
    const keep: WriteOffPrefill = { warehouseId: value.warehouseId, product: value.product, quantity: String(value.quantity), reasonId: typeof answer.reason === 'string' ? answer.reason : undefined, ...(typeof answer.remarks === 'string' && answer.remarks.trim() ? { remarks: answer.remarks.trim() } : {}) };

    const warehouse = await findWarehouse(this.prisma, user, value.warehouseId);
    if (!warehouse) return this.again(link, user, conversation.id, ['That warehouse is not available to you. Choose another.'], { ...keep, warehouseId: undefined });

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId ?? undefined, conversationId: conversation.id, linkId: link.id });
    try {
      const out = (await this.inventory.draftWriteOffFromForm(ctx, {
        shop_id: warehouse.id,
        product_query: value.product,
        quantity: value.quantity,
        reason: value.reason,
        ...(value.remarks ? { remarks: value.remarks } : {}),
      })) as { task_number?: number; summary?: string; clarify?: string; candidates?: unknown[] };
      if (out.clarify) return this.again(link, user, conversation.id, [clarifyLine({ clarify: out.clarify, candidates: out.candidates })], keep);
      if (typeof out.task_number !== 'number' || !out.summary) return { body: '⚠️ Sorry, I could not prepare that write-off. Please try again from the menu.' };
      return approvalReply(out.task_number, out.summary);
    } catch (err) {
      if (err instanceof Error && /must be|cannot be|may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that write-off. ${err.message}` };
      throw err;
    }
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: WriteOffPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Inventory, then Write off stock.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
