import { Injectable, OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { GoodsReceiptWriteToolsService } from '../ai/tools/write/goods-receipt-write-tools.service';
import type { AgentToolContext } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { approvalReply, FlowFormRegistry, problemList, SOMETHING_WRONG_REPLY, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkReceiveAnswer, type ReceiveContext, type ReceivePrefill } from './receive-lines';
import { ReceiveGoodsFormService } from './receive-goods-form.service';
import { RECEIVE_GOODS_FLOW } from './receive-goods.flow';

/**
 * Takes a finished "Receive goods" form and makes the goods receipt draft. The order is the one in the session, never one named by the
 * form; lines are matched by their number; the order is read again now (as this person) so nothing more than is left on a line is
 * taken, and the storage location must be an active one of the order's warehouse. The receipt is created as a draft on approval; its
 * goods go into stock only when it is posted, which is its own approval.
 */
@Injectable()
export class ReceiveGoodsAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = RECEIVE_GOODS_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly receipts: GoodsReceiptWriteToolsService,
    private readonly form: ReceiveGoodsFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayReceive(user))) return { body: '⛔ Your account may not receive goods.' };
    const context = (session.context ?? null) as ReceiveContext | null;
    if (!context?.poId || !Array.isArray(context.lines)) return { body: SOMETHING_WRONG_REPLY };

    const checked = checkReceiveAnswer(answer, context);
    if (!checked.ok) return this.again(link, user, conversation.id, context.poId, checked.problems, checked.prefill);
    const { value } = checked;
    const prefill: ReceivePrefill = { items: typeof answer.items === 'string' ? answer.items.trim() : undefined, ...(value.supplierRef ? { supplierRef: value.supplierRef } : {}), ...(value.remarks ? { remarks: value.remarks } : {}), ...(value.storageLocationId ? { storageLocationId: value.storageLocationId } : {}) };

    const place = await this.place(user, context, value.storageLocationId);
    if (!place.ok) return this.again(link, user, conversation.id, context.poId, [place.problem], prefill);

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId ?? undefined, conversationId: conversation.id, linkId: link.id });
    const result = await this.receipts.draftReceiptFromForm(ctx, {
      po_id: context.poId,
      storage_location_id: place.id,
      lines: value.items.map((i) => ({ productId: i.productId, rate: i.rate, quantity: i.quantity, ...(i.batchNumber ? { batchNumber: i.batchNumber } : {}), ...(i.expiryDate ? { expiryDate: i.expiryDate } : {}) })),
      ...(value.supplierRef ? { supplier_ref: value.supplierRef } : {}),
      ...(value.remarks ? { remarks: value.remarks } : {}),
      full: value.full,
    });
    // The order changed since the form opened (or is no longer receivable): said, with a fresh form.
    if ('clarify' in result) return this.again(link, user, conversation.id, context.poId, [result.clarify], { ...prefill, items: undefined });

    const hidden = context.lines.length - context.shown;
    const more = hidden > 0 ? `\n\n${hidden} more line${hidden === 1 ? '' : 's'} of ${context.poNumber} stay on the order for the next receipt.` : '';
    return approvalReply(result.task_number, `${result.summary}${more}`);
  }

  /** What only the database knows: the order's warehouse is one this person may act in, and the location is an active one of it. */
  private async place(user: RequestUser, context: ReceiveContext, chosen: string | undefined): Promise<{ ok: true; id: string } | { ok: false; problem: string }> {
    const no = (problem: string) => ({ ok: false as const, problem });
    if (!accessibleShopIds(user).includes(context.shopId)) return no('That order’s warehouse is not one you can use.');
    const locations = await this.prisma.storageLocation.findMany({ where: { shopId: context.shopId, isActive: true }, select: { id: true }, orderBy: { code: 'asc' } });
    if (chosen) return locations.some((l) => l.id === chosen) ? { ok: true, id: chosen } : no('That storage location does not belong to the order’s warehouse. Choose one of its locations.');
    if (locations.length === 1) return { ok: true, id: locations[0]!.id };
    if (locations.length > 1) return no('Choose a storage location for this warehouse.');
    return no('This warehouse has no storage location yet. Add one in the app (Settings, Storage locations), then receive the goods.');
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, poId: string, problems: string[], prefill: ReceivePrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, poId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Goods Receipt, then Receive goods.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
