import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { draftButtons } from '../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../reading/reading-draft';
import { ReadingDraftService } from '../reading/reading-draft.service';
import { TypedReadingService } from '../reading/typed-reading.service';
import { FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkPurchaseOrderAnswer, type PurchaseOrderAnswer, type PurchaseOrderOffer, type PurchaseOrderPrefill } from './purchase-order-answer';
import { PurchaseOrderFormService } from './purchase-order-form.service';
import { PurchaseOrderV2FormService } from './purchase-order-v2/purchase-order-v2.form.service';
import { PURCHASE_ORDER_FLOW } from './purchase-order.flow';

/**
 * Takes a finished "New purchase order" form and makes the purchase order draft. The supplier is read again from the database by id
 * (the name that goes on the draft is the stored one, never what the form carried), the warehouse must be one this person may act
 * in, and the items go through the same path as a typed list: kept as a reading with no photo, matched to the company's products, and
 * drafted by the same code, so the review, the chat edits ("3 qty 20"), the "not in your products" handling and the approval are
 * the same as for a photo of the order. Nothing is created until Approve.
 */
@Injectable()
export class PurchaseOrderAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = PURCHASE_ORDER_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: PurchaseOrderFormService,
    private readonly forms: FlowFormRegistry,
    // The live three-screen form, when it has been switched on for the person's company (it then opens in place of this one).
    @Optional() @Inject(PurchaseOrderV2FormService) private readonly live?: PurchaseOrderV2FormService,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, async ({ link, user, conversationId }) => (await this.live?.open(link, user, conversationId)) ?? this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not create purchase orders.' };
    const offered = (session.context ?? null) as PurchaseOrderOffer | null;
    const checked = checkPurchaseOrderAnswer(answer, offered);
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);

    const found = await this.resolve(user, checked.value);
    if (typeof found === 'string') return this.again(link, user, conversation.id, [found], this.keep(checked.value));

    const companyId = user.companyId!;
    const number = await this.typed.saveTyped({ user, companyId, conversationId: conversation.id, action: 'purchase_order', lines: checked.value.lines, party: found.supplierName, date: null });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, 'purchase_order', {
        supplier: found.supplierName,
        shopId: checked.value.warehouseId,
        ...(checked.value.remarks ? { remarks: checked.value.remarks } : {}),
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      const more = checked.value.truncated ? '\n\nOnly the first 200 lines were read. Send the rest as another order.' : '';
      return { body: `${task.summary ?? ''}${more}`, buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that order. ${err.message}` };
      throw err;
    }
  }

  /** What only the database knows: the supplier's stored name, and the warehouse being one this person may act in. A string is the problem. */
  private async resolve(user: RequestUser, value: PurchaseOrderAnswer): Promise<{ supplierName: string } | string> {
    if (!accessibleShopIds(user).includes(value.warehouseId)) return 'That warehouse is not one you can use. Choose another.';
    const shop = await this.prisma.shop.findFirst({ where: { id: value.warehouseId, isActive: true }, select: { id: true } });
    if (!shop) return 'That warehouse is not available. Choose another.';
    if (value.supplier.kind === 'typed') return { supplierName: value.supplier.name };
    const supplier = await this.prisma.supplier.findFirst({ where: { id: value.supplier.id, companyId: user.companyId!, isActive: true }, select: { supplierName: true } });
    return supplier ? { supplierName: supplier.supplierName } : 'That supplier is not available. Choose another.';
  }

  /** Everything that was fine, to open the form again with. The items are kept as they were typed. */
  private keep(value: PurchaseOrderAnswer): PurchaseOrderPrefill {
    return {
      ...(value.supplier.kind === 'listed' ? { supplierId: value.supplier.id } : { supplierName: value.supplier.name }),
      warehouseId: value.warehouseId,
      items: value.itemsText,
      ...(value.remarks ? { remarks: value.remarks } : {}),
    };
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: PurchaseOrderPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Purchase Orders, then Create a PO.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}

